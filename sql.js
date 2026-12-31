// Dialect-neutral SQL formatter. It only changes whitespace and the case of
// reserved words; strings, quoted names and comments are kept exactly.

const INDENT = '  ';

const KEYWORDS = new Set(`
  ADD ALL ALTER AND ANY AS ASC BETWEEN BY CASE CHECK CONFLICT CONSTRAINT CREATE CROSS DEFAULT DELETE
  DESC DISTINCT DO DROP DUPLICATE ELSE END EXCEPT EXISTS EXPLAIN FOREIGN FROM FULL GRANT GROUP HAVING IF ILIKE
  IN INDEX INNER INSERT INTERSECT INTO IS JOIN LATERAL LEFT LIKE LIMIT MATCHED MERGE NATURAL NOT NULL
  NULLS OFFSET ON OR ORDER OUTER OVER PARTITION PRIMARY RECURSIVE REFERENCES RETURNING REVOKE RIGHT SELECT SET
  TABLE THEN TO UNION UNIQUE UPDATE USING VALUES VIEW WHEN WHERE WITH
`.trim().split(/\s+/));

// Other statements (GRANT, SET, ...) stay on one line.
const STRUCTURED = new Set(['SELECT', 'WITH', 'INSERT', 'UPDATE', 'DELETE', 'MERGE', 'CREATE', 'EXPLAIN', 'REPLACE']);
const SPACED_OPERATORS = new Set(['=', '<>', '!=', '<', '>', '<=', '>=', '||']);
const JOIN_WORDS = new Set(['NATURAL', 'LEFT', 'RIGHT', 'FULL', 'INNER', 'CROSS', 'OUTER']);

function tokenize(text, backslashEscapes) {
  const string = backslashEscapes ? /'(?:\\[^]|''|[^'\\])*'/ : /'(?:''|[^'])*'/;
  const rules = [
    ['space', /\s+/],
    ['line', /--[^\n]*|#(?=\s)[^\n]*|(?<=^[ \t]*)#[^\n]*/m],
    ['block', /\/\*[^]*?\*\//],
    ['quoted', string],
    ['quoted', /"(?:""|[^"])*"|`(?:``|[^`])*`|\[[^\]]*\]|\$(\w*)\$[^]*?\$\1\$/],
    ['number', /\d+(?:\.\d+)?\w*/],
    ['word', /[\p{L}_@#$][\p{L}\p{M}\p{N}_@#$]*/u],
    ['operator', /=(?=[-+:])|(?:(?!--|\/\*)[=<>!+\-*/%|&^~:])+/],
    ['punctuation', /[^]/],
  ].map(([type, regex]) => [type, new RegExp(regex.source, `${regex.flags}y`)]);

  const tokens = [];
  let position = 0;
  let space = false;
  let newline = false;
  while (position < text.length) {
    for (const [type, regex] of rules) {
      regex.lastIndex = position;
      const value = regex.exec(text)?.[0];
      if (!value) continue;
      position += value.length;
      if (type === 'space') {
        space = true;
        newline = value.includes('\n');
        break;
      }
      if ((type === 'punctuation' && /['"`]/.test(value)) || text.startsWith('/*', position - value.length) && type !== 'block') {
        throw new Error('Unclosed quote or comment');
      }
      const previous = tokens.at(-1);
      const qualified = previous?.value === '.' && !space;
      tokens.push({
        type,
        value: type === 'line' ? value.trimEnd() : value,
        word: type === 'word' && !qualified ? value.toUpperCase() : '',
        space,
        newline,
      });
      space = false;
      newline = false;
      break;
    }
  }
  return tokens;
}

function read(text) {
  // \' is an escape in some dialects and a literal backslash in others.
  if (text.includes("\\'")) {
    try {
      return tokenize(text, true);
    } catch {}
  }
  return tokenize(text, false);
}

export function formatSql(text) {
  const tokens = read(text.trim());
  let out = '';
  let level = 0; // indentation of the current line
  let pending = null; // indentation of a line break not written yet
  let blankLine = false;
  let stack;
  let statement;

  const isComment = (token) => token?.type === 'line' || token?.type === 'block';
  const nextFrom = (i) => {
    while (isComment(tokens[i])) i += 1;
    return i;
  };
  const wordAt = (i) => tokens[i]?.word ?? '';
  const breakLine = (indent) => { pending = indent; };

  const startStatement = (i) => {
    let first = i;
    while (first < tokens.length && !tokens[first].word && tokens[first].value !== ';') first += 1;
    statement = { first: wordAt(first), start: nextFrom(i), isTable: false };
    stack = [{ type: STRUCTURED.has(statement.first) ? 'block' : 'inline', base: 0, clause: '' }];
  };

  const write = (token, value, previous) => {
    if (pending !== null && out) {
      level = pending;
      out += (blankLine ? '\n\n' : '\n') + INDENT.repeat(level);
    } else if (out) {
      const tight = previous.value === '(' || [')', ',', ';'].includes(token.value);
      const spaced = previous.value === ','
        || SPACED_OPERATORS.has(token.value) || SPACED_OPERATORS.has(previous.value);
      if (!tight && (token.space || spaced)) out += ' ';
    }
    pending = null;
    blankLine = false;
    out += value;
  };

  // Which clause starts at token i, if any.
  const clauseAt = (i, frame) => {
    const word = wordAt(i);
    const next = wordAt(i + 1);
    const before = wordAt(i - 1);
    switch (word) {
      case 'SELECT': case 'WHERE': case 'HAVING': case 'LIMIT': case 'RETURNING':
      case 'UNION': case 'EXCEPT': case 'INTERSECT':
        return word;
      case 'GROUP': case 'ORDER':
        return next === 'BY' ? word : '';
      case 'FROM':
        if (before === 'DELETE') return '';
        return before === 'DISTINCT' && ['IS', 'NOT'].includes(wordAt(i - 2)) ? '' : word;
      case 'WITH':
        return i === frame.start ? word : '';
      case 'VALUES':
        if (frame.hasValues) return '';
        frame.hasValues = true;
        return word;
      case 'SET':
        return ['UPDATE', 'INSERT', 'MERGE', 'WITH'].includes(statement.first) ? word : '';
      case 'ON':
        return next === 'CONFLICT' || next === 'DUPLICATE' ? 'CONFLICT' : '';
      case 'WHEN':
        return statement.first === 'MERGE' ? word : '';
      default: {
        if (JOIN_WORDS.has(before)) return '';
        let j = i;
        while (JOIN_WORDS.has(wordAt(j))) j += 1;
        return wordAt(j) === 'JOIN' || (j > i && wordAt(j) === 'APPLY') ? 'JOIN' : '';
      }
    }
  };

  startStatement(0);
  stack[0].start = statement.start;

  tokens.forEach((token, i) => {
    const previous = tokens[i - 1];
    const { word } = token;
    let frame = stack.at(-1);

    if (isComment(token)) {
      const resume = pending;
      if (token.newline) breakLine(pending ?? level);
      else if (!blankLine) pending = null;
      write(token, token.value, previous);
      if (token.type === 'line' || resume !== null) breakLine(resume ?? level);
      return;
    }

    let after = null;

    if (word === 'CASE' && frame.type !== 'inline') {
      write(token, 'CASE', previous);
      stack.push({ type: 'case', base: level });
      return;
    }
    if (frame.type === 'case') {
      if (word === 'WHEN' || word === 'ELSE') breakLine(frame.base + 1);
      if (word === 'END') {
        breakLine(frame.base);
        stack.pop();
      }
    } else if (frame.type === 'block' && word) {
      const clause = clauseAt(i, frame);
      if (clause) {
        frame.clause = clause;
        frame.between = false;
        if (i !== frame.start) breakLine(frame.base);
        if (['SELECT', 'SET', 'VALUES'].includes(clause)) {
          if (!['DISTINCT', 'ALL'].includes(wordAt(i + 1))) after = frame.base + 1;
        }
      } else if (['DISTINCT', 'ALL'].includes(word) && wordAt(i - 1) === 'SELECT') {
        after = frame.base + 1;
      } else if (word === 'BETWEEN') {
        frame.between = true;
      } else if (word === 'AND' && frame.between) {
        frame.between = false;
      } else if ((word === 'AND' || word === 'OR') && ['WHERE', 'HAVING', 'JOIN'].includes(frame.clause)) {
        breakLine(frame.base + 1);
      }
      if (word === 'TABLE' && statement.first === 'CREATE' && stack.length === 1) statement.isTable = true;
      if (word === 'AS') statement.isTable = false;
    }

    if (token.value === ')' && stack.length > 1) {
      while (stack.length > 2 && frame.type === 'case') {
        stack.pop();
        frame = stack.at(-1);
      }
      stack.pop();
      if (frame.close !== undefined) breakLine(frame.close);
    }

    // KEY alone is a common column name.
    const isKeyword = KEYWORDS.has(word)
      || (word === 'KEY' && ['PRIMARY', 'FOREIGN', 'DUPLICATE'].includes(wordAt(i - 1)));
    write(token, isKeyword ? word : token.value, previous);

    if (token.value === '(') {
      const start = nextFrom(i + 1);
      const isQuery = ['SELECT', 'WITH'].includes(wordAt(start));
      if (isQuery) {
        stack.push({ type: 'block', base: level + 1, close: level, clause: '', start });
        after = level + 1;
      } else if (statement.isTable && stack.length === 1) {
        statement.isTable = false;
        stack.push({ type: 'columns', base: level + 1, close: level });
        after = level + 1;
      } else {
        stack.push({ type: 'inline' });
      }
    } else if (token.value === ',') {
      if (frame.type === 'columns') after = frame.base;
      else if (frame.type === 'block' && ['SELECT', 'SET', 'VALUES'].includes(frame.clause)) after = frame.base + 1;
      else if (frame.type === 'block' && frame.clause === 'WITH') after = frame.base;
    } else if (token.value === ';') {
      startStatement(i + 1);
      stack[0].start = statement.start;
      after = 0;
      blankLine = true;
    }
    if (after !== null) breakLine(after);
  });

  return out;
}
