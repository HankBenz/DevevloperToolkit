import { transforms } from './transforms.js';

const ERRORS = {
  urlEncode: 'The input contains invalid characters.',
  urlDecode: 'The input isn’t valid URL-encoded text. Check for a stray % sign.',
  base64Decode: 'The input isn’t valid Base64 text.',
  jsonFormat: 'The input isn’t valid JSON.',
  jsonMinify: 'The input isn’t valid JSON.',
  sqlFormat: 'The input has an unclosed quote or comment.',
  jwtDecode: 'The input isn’t a valid JWT. It should be three Base64 parts separated by dots.',
};

const NOTES = {
  jwtDecode: 'Decoded only. The signature was not verified.',
};

const LIVE_KEY = 'toolkit-live';

const input = document.getElementById('input');
const output = document.getElementById('output');
const copy = document.getElementById('copy');
const reuse = document.getElementById('reuse');
const live = document.getElementById('live');
const status = document.getElementById('status');
const actions = document.querySelector('.actions');
const result = document.querySelector('.result');

let activeButton = null;

function setStatus(message, isError = false) {
  status.textContent = message;
  status.classList.toggle('error', isError);
}

function setOutput(text) {
  output.value = text;
  copy.disabled = text === '';
  reuse.disabled = text === '';
}

function markActive(active) {
  activeButton = active;
  for (const button of actions.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', button === active);
  }
  // The output card takes the colour of the tool that produced it.
  if (active) result.dataset.tone = active.closest('[data-tone]').dataset.tone;
}

function convert() {
  const { action } = activeButton.dataset;
  if (input.value === '') {
    setOutput('');
    setStatus('');
    return;
  }
  try {
    setOutput(transforms[action](input.value));
    setStatus(NOTES[action] ?? '');
  } catch {
    setOutput('');
    setStatus(ERRORS[action] ?? 'The input couldn’t be converted.', true);
  }
}

// Clear the old result so it never sits next to input it didn't come from.
function reset() {
  setOutput('');
  setStatus('');
  markActive(null);
}

actions.addEventListener('click', (event) => {
  const button = event.target.closest('button');
  if (!button) return;
  markActive(button);
  convert();
});

input.addEventListener('input', () => {
  if (live.checked && activeButton) convert();
  else reset();
});

// Storage can be blocked; live mode then just isn't remembered.
try {
  live.checked = localStorage.getItem(LIVE_KEY) !== 'off';
} catch {
  live.checked = true;
}

live.addEventListener('change', () => {
  try {
    localStorage.setItem(LIVE_KEY, live.checked ? 'on' : 'off');
  } catch {}
});

// Deselects the tool so live mode doesn't apply it twice.
reuse.addEventListener('click', () => {
  input.value = output.value;
  reset();
  setStatus('Output moved to the input. Choose the next tool.');
  input.focus();
});

copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(output.value);
    setStatus('Copied to clipboard.');
  } catch {
    // Clipboard API is missing on plain http and can be denied.
    output.focus();
    output.select();
    if (document.execCommand('copy')) setStatus('Copied to clipboard.');
    else setStatus('Copying was blocked. The output is selected, so copy it with your keyboard.', true);
  }
});

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch((error) => {
    console.warn('Offline support unavailable:', error);
  });
}
