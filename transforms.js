import { formatSql } from './sql.js';

const HTML_ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

// Only single entities reach innerHTML, so markup in the input is never parsed.
function decodeEntity(entity) {
  const el = document.createElement('textarea');
  el.innerHTML = entity;
  return el.value;
}

// Re-spaces the original tokens instead of using JSON.stringify, which would
// round large numbers and drop duplicate keys. JSON.parse only validates.
function respaceJson(text, indent) {
  JSON.parse(text);
  const tokens = text.match(/"(?:\\.|[^"\\])*"|[{}[\],:]|[^\s{}[\],:"]+/g);
  if (!indent) return tokens.join('');

  let depth = 0;
  let out = '';
  const newline = () => `\n${indent.repeat(depth)}`;
  tokens.forEach((token, i) => {
    if (token === '{' || token === '[') {
      depth += 1;
      out += token;
      if (!/^[}\]]$/.test(tokens[i + 1])) out += newline();
    } else if (token === '}' || token === ']') {
      depth -= 1;
      out += /^[{[]$/.test(tokens[i - 1]) ? token : newline() + token;
    } else if (token === ',') {
      out += token + newline();
    } else {
      out += token === ':' ? ': ' : token;
    }
  });
  return out;
}

const upperFirst = (word) => word.replace(/^./u, (c) => c.toUpperCase());

// Splits on punctuation, spaces and camelCase humps. Each line is one name.
function joinWords(text, separator, change = (word) => word) {
  return text.split('\n').map((line) => {
    const words = line
      .replace(/['’]/g, '')
      .replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2')
      .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, '$1 $2')
      .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
    return words.map((word, i) => change(word.toLowerCase(), i)).join(separator);
  }).join('\n');
}

export const transforms = {
  urlEncode: (text) => encodeURIComponent(text),

  urlDecode: (text) => decodeURIComponent(text),

  // btoa/atob only handle bytes, so go through UTF-8.
  base64Encode(text) {
    let binary = '';
    for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
    return btoa(binary);
  },

  // Also accepts the URL-safe alphabet.
  base64Decode(text) {
    const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  },

  htmlEncode: (text) => text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]),

  htmlDecode: (text) => text.replace(/&(?:#\d+|#x[\da-f]+|[a-z][\da-z]*);/gi, decodeEntity),

  // First letter of each word; the rest is left as typed.
  capitalize: (text) =>
    text.replace(/(?<![\p{L}\p{M}\p{N}'’])\p{L}/gu, (c) => c.toUpperCase()),

  swapCase: (text) =>
    text.replace(/\p{L}/gu, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase())),

  upperCase: (text) => text.toUpperCase(),

  lowerCase: (text) => text.toLowerCase(),

  sentenceCase: (text) =>
    text.toLowerCase().replace(/(^|[.!?]\s+|\n)([^\p{L}\p{N}\n]*)(\p{L})/gu, (_, start, gap, c) => start + gap + c.toUpperCase()),

  camelCase: (text) => joinWords(text, '', (word, i) => (i ? upperFirst(word) : word)),

  pascalCase: (text) => joinWords(text, '', upperFirst),

  snakeCase: (text) => joinWords(text, '_'),

  kebabCase: (text) => joinWords(text, '-'),

  constantCase: (text) => joinWords(text, '_', (word) => word.toUpperCase()),

  jsonFormat: (text) => respaceJson(text, '  '),

  jsonMinify: (text) => respaceJson(text, ''),

  sqlFormat: (text) => formatSql(text),

  // Shows the header and payload. The signature is not checked.
  jwtDecode(text) {
    const parts = text.trim().replace(/^Bearer\s+/i, '').split('.');
    if (parts.length !== 3) throw new Error('A JWT has three parts');
    const [header, payload] = parts.slice(0, 2).map((part) => {
      const json = transforms.base64Decode(part);
      JSON.parse(json);
      return json;
    });
    return respaceJson(`{"header":${header},"payload":${payload}}`, '  ');
  },
};
