let config = null;
let appInfo = { name: 'TextSnap', version: '', isPackaged: false };
let loginItem = { supported: false, openAtLogin: false };
let axTrusted = null;
let currentPane = 'general';
let editingModelId = null;
let editingPromptId = null;
let sheetProvider = 'openai';
let lastFocus = null;
let testRun = 0;
let recordingShortcut = false;
let recordHandler = null;
let recordKeyUpHandler = null;
let shortcutStatusTimer = null;
let pendingDelete = null;
let toastTimer = null;
let onboardingProvider = null;
let onboardingFailedKey = null;
let permPollTimer = null;
let permOpenedSettings = false;
let tutorialBusy = false;
let tutorialDone = false;
let streamTarget = null;

const $ = (id) => document.getElementById(id);

const DEFAULT_SHORTCUT = 'CommandOrControl+Shift+K';
const PANES = ['general', 'models', 'prompts'];
const PANE_TITLES = { general: 'General', models: 'Models', prompts: 'Prompts' };
const PANE_STORAGE_KEY = 'textsnap.settings.pane';

const TUTORIAL_SAMPLE = 'lets meet tommorow at 3, i think itll work out good.';

const PROVIDERS = [
  {
    id: 'openai',
    label: 'OpenAI',
    keyUrl: 'https://platform.openai.com/api-keys',
    modelsUrl: 'https://platform.openai.com/docs/models',
    keyPlaceholder: 'sk-…',
    baseURL: 'optional',
    preset: { name: 'GPT-5.6 Luna', modelId: 'gpt-5.6-luna' },
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    keyUrl: 'https://console.anthropic.com/settings/keys',
    modelsUrl: 'https://docs.anthropic.com/en/docs/about-claude/models/overview',
    keyPlaceholder: 'sk-ant-…',
    baseURL: 'none',
    preset: { name: 'Claude Sonnet 5', modelId: 'claude-sonnet-5' },
  },
  {
    id: 'google',
    label: 'Google',
    keyUrl: 'https://aistudio.google.com/apikey',
    modelsUrl: 'https://ai.google.dev/gemini-api/docs/models',
    keyPlaceholder: 'AIza…',
    baseURL: 'none',
    preset: { name: 'Gemini 3.5 Flash', modelId: 'gemini-3.5-flash' },
  },
  {
    id: 'openai-compatible',
    label: 'Custom',
    keyUrl: null,
    modelsUrl: 'https://openrouter.ai/models',
    keyPlaceholder: 'API key',
    baseURL: 'required',
    preset: { name: '', modelId: '' },
  },
];

const ONBOARDING_PROVIDERS = ['openai', 'anthropic'];

const providerById = (id) => PROVIDERS.find((p) => p.id === id) || PROVIDERS[PROVIDERS.length - 1];
const swatchFor = (id) => ({ openai: 'openai', anthropic: 'anthropic', google: 'google' }[id] || 'compatible');
const providerLabel = (id) => (id === 'openai-compatible' ? 'Custom API' : providerById(id).label);

const ICONS = {
  edit: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M10.4 3.1 12.9 5.6M3 13l.8-3.3L10.8 2.7a1.7 1.7 0 0 1 2.5 2.4L6.3 12.2 3 13Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 4.5h9M6 4.5V3h4v1.5M4.5 4.5l.6 8.2a1 1 0 0 0 1 .8h4a1 1 0 0 0 1-.8l.5-8.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
};

// =============== Init ===============

async function init() {
  [config, appInfo, loginItem] = await Promise.all([
    window.api.getConfig(),
    window.api.getAppInfo(),
    window.api.getLoginItem(),
  ]);

  renderAppInfo();
  renderProviderPicks($('model-provider-picks'), (id) => selectSheetProvider(id));
  renderProviderPicks($('empty-provider-picks'), (id) => openModelSheet(null, id));
  setupNav();
  setupOnboarding();
  setupListeners();
  renderAll();

  const requested = new URLSearchParams(location.search).get('pane');
  const stored = localStorage.getItem(PANE_STORAGE_KEY);
  showPane(PANES.includes(requested) ? requested : PANES.includes(stored) ? stored : 'general');

  await resumeOnboarding();
  refreshStatus();
}

function renderAll() {
  renderModels();
  renderPrompts();
  renderShortcut();
  renderLoginItem();
  renderStatus();
}

function renderAppInfo() {
  const version = appInfo.version ? `Version ${appInfo.version}` : '';
  $('sidebar-version').textContent = version;
  $('version-desc').textContent = appInfo.isPackaged
    ? `You’re on TextSnap ${appInfo.version}. Updates are checked automatically.`
    : `TextSnap ${appInfo.version} (development build)`;
}

// =============== Navigation ===============

function setupNav() {
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.addEventListener('click', () => showPane(item.dataset.pane));
  });
  $('scroll').addEventListener('scroll', (e) => {
    document.querySelector('.toolbar').classList.toggle('scrolled', e.target.scrollTop > 2);
  });
}

function showPane(id) {
  if (!PANES.includes(id)) return;
  currentPane = id;
  localStorage.setItem(PANE_STORAGE_KEY, id);
  document.querySelectorAll('.nav-item').forEach((t) => {
    const active = t.dataset.pane === id;
    t.classList.toggle('active', active);
    if (active) t.setAttribute('aria-current', 'page');
    else t.removeAttribute('aria-current');
  });
  document.querySelectorAll('.pane').forEach((p) => {
    p.classList.toggle('active', p.id === `pane-${id}`);
  });
  document.querySelectorAll('[data-toolbar-for]').forEach((b) => {
    b.classList.toggle('hidden', b.dataset.toolbarFor !== id || (id === 'models' && !config.models.length));
  });
  $('toolbar-title').textContent = PANE_TITLES[id];
  $('scroll').scrollTop = 0;
  if (recordingShortcut) stopRecording();
}

// =============== Status (General pane, badges) ===============

async function refreshStatus() {
  axTrusted = await window.api.checkAccessibility();
  renderStatus();
}

function renderStatus() {
  const noModel = !config.models.length;
  const axOff = axTrusted === false;

  const pill = $('ax-status');
  pill.classList.toggle('is-on', axTrusted === true);
  pill.classList.toggle('is-off', axOff);
  $('ax-status-text').textContent = axTrusted == null ? 'Checking…' : axTrusted ? 'Allowed' : 'Not allowed';
  $('open-accessibility-btn').classList.toggle('hidden', axTrusted !== false);

  $('nav-badge-general').classList.toggle('hidden', !axOff);
  $('nav-badge-models').classList.toggle('hidden', !noModel);

  const callout = $('status-callout');
  let issue = null;
  if (noModel) {
    issue = {
      title: 'Add a model to start',
      body: 'TextSnap needs an AI model before the shortcut can rewrite text.',
      action: 'Add Model…',
      run: () => { showPane('models'); openModelSheet(null); },
    };
  } else if (axOff) {
    issue = {
      title: 'Accessibility access is off',
      body: 'TextSnap can’t copy or paste your text until you allow it.',
      action: 'Open System Settings…',
      run: () => window.api.openAccessibilitySettings(),
    };
  }
  callout.classList.toggle('hidden', !issue);
  if (issue) {
    $('callout-title').textContent = issue.title;
    $('callout-body').textContent = issue.body;
    $('callout-action').textContent = issue.action;
    $('callout-action').onclick = issue.run;
  }
}

// =============== Login item ===============

function renderLoginItem() {
  const toggle = $('login-toggle');
  toggle.checked = loginItem.openAtLogin;
  toggle.disabled = !loginItem.supported;
  $('login-desc').textContent = loginItem.supported
    ? 'Keep TextSnap ready in the menu bar after you restart.'
    : 'Available in the installed app.';
  $('onboarding-login-row').classList.toggle('hidden', !loginItem.supported);
}

async function setLoginItem(on) {
  if (!loginItem.supported) return;
  loginItem.openAtLogin = await window.api.setLoginItem(on);
  renderLoginItem();
}

// =============== Models ===============

function renderProviderPicks(root, onPick) {
  root.innerHTML = '';
  PROVIDERS.forEach((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pick';
    btn.dataset.provider = p.id;
    btn.innerHTML = `<span class="swatch ${swatchFor(p.id)}"></span>${esc(p.label)}`;
    btn.addEventListener('click', () => onPick(p.id));
    root.appendChild(btn);
  });
}

function renderModels() {
  const list = $('models-list');
  const empty = $('models-empty');
  list.innerHTML = '';

  const hasModels = config.models.length > 0;
  empty.classList.toggle('hidden', hasModels);
  list.classList.toggle('hidden', !hasModels);
  $('add-model-btn').classList.toggle('hidden', !hasModels || currentPane !== 'models');

  config.models.forEach((m) => {
    list.appendChild(buildRow({
      active: m.id === config.activeModelId,
      title: esc(m.name),
      swatch: swatchFor(m.provider),
      sub: esc(`${providerLabel(m.provider)} · ${m.modelId}`),
      onSelect: () => {
        if (config.activeModelId === m.id) return;
        config.activeModelId = m.id;
        save();
        renderModels();
        toast(`Now using ${m.name}`);
      },
      onEdit: () => openModelSheet(m.id),
      onDelete: () => requestDelete('model', m.id),
      confirming: pendingDelete?.type === 'model' && pendingDelete.id === m.id,
    }));
  });
}

function openModelSheet(id, providerId = 'openai') {
  resetModelTest();
  hideError('model-form-error');
  clearInvalid('model-form');
  setKeyVisibility(false);

  if (id) {
    const m = config.models.find((x) => x.id === id);
    if (!m) return;
    editingModelId = id;
    $('model-form-title').textContent = 'Edit Model';
    $('model-save-btn').textContent = 'Save';
    $('model-name').value = m.name === m.modelId ? '' : m.name;
    $('model-apikey').value = m.apiKey;
    $('model-baseurl').value = m.baseURL || '';
    $('model-modelid').value = m.modelId;
    setSheetProvider(m.provider);
  } else {
    editingModelId = null;
    $('model-form-title').textContent = 'Add Model';
    $('model-save-btn').textContent = 'Add Model';
    $('model-apikey').value = '';
    $('model-name').value = '';
    $('model-modelid').value = '';
    $('model-baseurl').value = '';
    selectSheetProvider(providerId);
  }
  openSheet('model-sheet', id ? $('model-modelid') : $('model-apikey'));
}

// Switching provider swaps in that provider's suggested model, unless the
// user already typed a custom one.
function selectSheetProvider(id) {
  const next = providerById(id);
  const presetIds = PROVIDERS.map((p) => p.preset.modelId);
  const presetNames = PROVIDERS.map((p) => p.preset.name);
  const modelId = $('model-modelid');
  const name = $('model-name');
  if (!modelId.value.trim() || presetIds.includes(modelId.value.trim())) modelId.value = next.preset.modelId;
  if (!name.value.trim() || presetNames.includes(name.value.trim())) name.value = next.preset.name;
  if (next.baseURL === 'none') $('model-baseurl').value = '';
  setSheetProvider(id);
  resetModelTest();
}

function setSheetProvider(id) {
  sheetProvider = id;
  const p = providerById(id);
  $('model-provider').value = id;
  document.querySelectorAll('#model-provider-picks .pick').forEach((btn) => {
    const active = btn.dataset.provider === id;
    btn.classList.toggle('active', active);
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(active));
  });

  $('model-apikey').placeholder = p.keyPlaceholder;
  $('model-key-hint').innerHTML = p.keyUrl
    ? `<a class="link" href="${p.keyUrl}" data-external-link>Get your ${esc(p.label)} API key ↗</a> · Stored only on this Mac.`
    : 'Stored only on this Mac. Local servers like Ollama accept any value.';
  $('model-id-hint').innerHTML = `<a class="link" href="${p.modelsUrl}" data-external-link>Browse ${id === 'openai-compatible' ? 'OpenRouter' : esc(p.label)} models ↗</a>`;
  $('model-modelid').placeholder = id === 'openai-compatible' ? 'e.g. meta-llama/llama-3.3-70b-instruct' : `e.g. ${p.preset.modelId}`;

  $('baseurl-row').classList.toggle('hidden', p.baseURL === 'none');
  $('baseurl-optional').textContent = p.baseURL === 'required' ? 'required' : 'optional';
  $('model-baseurl').placeholder = p.baseURL === 'required' ? 'https://openrouter.ai/api/v1' : 'https://api.openai.com/v1';
}

function readModelForm() {
  const modelId = $('model-modelid').value.trim();
  return {
    provider: sheetProvider,
    apiKey: $('model-apikey').value.trim(),
    modelId,
    name: $('model-name').value.trim() || modelId,
    baseURL: providerById(sheetProvider).baseURL === 'none' ? '' : $('model-baseurl').value.trim(),
  };
}

function validateModelForm(model) {
  clearInvalid('model-form');
  const missing = [];
  if (!model.apiKey) missing.push(['model-apikey', 'an API key']);
  if (!model.modelId) missing.push(['model-modelid', 'a model ID']);
  if (providerById(model.provider).baseURL === 'required' && !model.baseURL) missing.push(['model-baseurl', 'a base URL']);
  if (missing.length) {
    missing.forEach(([fieldId]) => $(fieldId).classList.add('invalid'));
    showError('model-form-error', `Add ${joinList(missing.map(([, label]) => label))}.`);
    $(missing[0][0]).focus();
    return false;
  }
  if (model.baseURL && !/^https?:\/\/[^\s]+$/i.test(model.baseURL)) {
    $('model-baseurl').classList.add('invalid');
    showError('model-form-error', 'Base URL should start with http:// or https://');
    $('model-baseurl').focus();
    return false;
  }
  hideError('model-form-error');
  return true;
}

async function testModel() {
  const model = readModelForm();
  if (!validateModelForm(model)) return;
  const run = ++testRun;
  const btn = $('model-test-btn');
  const out = $('model-test-result');
  btn.classList.add('is-busy');
  out.className = 'test-result';
  out.innerHTML = '<span class="spinner" aria-hidden="true"></span>Testing…';
  const result = await window.api.testModel(model);
  if (run !== testRun) return;
  btn.classList.remove('is-busy');
  if (result.ok) {
    out.className = 'test-result is-ok';
    out.textContent = '✓ Connected';
    hideError('model-form-error');
  } else {
    out.className = 'test-result is-error';
    out.textContent = '✕ Failed';
    showError('model-form-error', result.error);
  }
}

function resetModelTest() {
  testRun++;
  $('model-test-btn').classList.remove('is-busy');
  $('model-test-result').className = 'test-result';
  $('model-test-result').textContent = '';
}

function saveModel() {
  const model = readModelForm();
  if (!validateModelForm(model)) return;

  const wasEdit = Boolean(editingModelId);
  if (wasEdit) {
    const m = config.models.find((x) => x.id === editingModelId);
    if (m) Object.assign(m, model);
  } else {
    const id = 'model_' + Date.now();
    config.models.push({ id, ...model });
    if (!config.activeModelId || config.models.length === 1) config.activeModelId = id;
  }

  save();
  renderAll();
  closeSheets();
  toast(wasEdit ? 'Model saved' : `Added ${model.name}`);
}

function deleteModel(id) {
  const removed = config.models.find((m) => m.id === id);
  config.models = config.models.filter((m) => m.id !== id);
  if (config.activeModelId === id) config.activeModelId = config.models[0]?.id || null;
  save();
  renderAll();
  toast(removed ? `Removed ${removed.name}` : 'Model removed');
}

// =============== Prompts ===============

function renderPrompts() {
  const list = $('prompts-list');
  const empty = $('prompts-empty');
  list.innerHTML = '';

  const hasPrompts = config.prompts.length > 0;
  empty.classList.toggle('hidden', hasPrompts);
  list.classList.toggle('hidden', !hasPrompts);

  config.prompts.forEach((p) => {
    list.appendChild(buildRow({
      active: p.id === config.activePromptId,
      title: esc(p.name),
      sub: highlightToken(p.template.replace(/\s+/g, ' ').trim()),
      onSelect: () => {
        if (config.activePromptId === p.id) return;
        config.activePromptId = p.id;
        save();
        renderPrompts();
        toast(`Now using ${p.name}`);
      },
      onEdit: () => openPromptSheet(p.id),
      onDelete: () => requestDelete('prompt', p.id),
      confirming: pendingDelete?.type === 'prompt' && pendingDelete.id === p.id,
    }));
  });
}

function openPromptSheet(id) {
  hideError('prompt-form-error');
  clearInvalid('prompt-form');
  if (id) {
    const p = config.prompts.find((x) => x.id === id);
    if (!p) return;
    editingPromptId = id;
    $('prompt-form-title').textContent = 'Edit Prompt';
    $('prompt-save-btn').textContent = 'Save';
    $('prompt-name').value = p.name;
    $('prompt-system').value = p.system || '';
    $('prompt-template').value = p.template;
  } else {
    editingPromptId = null;
    $('prompt-form-title').textContent = 'Add Prompt';
    $('prompt-save-btn').textContent = 'Add Prompt';
    $('prompt-name').value = '';
    $('prompt-system').value = '';
    $('prompt-template').value = 'Rewrite the following text:\n\n{text}';
  }
  openSheet('prompt-sheet', $('prompt-name'));
}

function savePrompt() {
  clearInvalid('prompt-form');
  const name = $('prompt-name').value.trim();
  const system = $('prompt-system').value.trim();
  const template = $('prompt-template').value.trim();

  if (!name || !template) {
    if (!name) $('prompt-name').classList.add('invalid');
    if (!template) $('prompt-template').classList.add('invalid');
    showError('prompt-form-error', name ? 'Add an instruction.' : 'Give the prompt a name.');
    (name ? $('prompt-template') : $('prompt-name')).focus();
    return;
  }
  if (!template.includes('{text}')) {
    $('prompt-template').classList.add('invalid');
    showError('prompt-form-error', 'Include {text} where the selected text should go.');
    $('prompt-template').focus();
    return;
  }

  const wasEdit = Boolean(editingPromptId);
  if (wasEdit) {
    const p = config.prompts.find((x) => x.id === editingPromptId);
    if (p) Object.assign(p, { name, system, template });
  } else {
    const id = 'prompt_' + Date.now();
    config.prompts.push({ id, name, system, template });
    if (!config.activePromptId) config.activePromptId = id;
  }

  save();
  renderPrompts();
  closeSheets();
  toast(wasEdit ? 'Prompt saved' : `Added ${name}`);
}

function deletePrompt(id) {
  const removed = config.prompts.find((p) => p.id === id);
  config.prompts = config.prompts.filter((p) => p.id !== id);
  if (config.activePromptId === id) config.activePromptId = config.prompts[0]?.id || null;
  save();
  renderPrompts();
  toast(removed ? `Removed ${removed.name}` : 'Prompt removed');
}

async function restoreDefaultPrompts() {
  config.prompts = await window.api.getDefaultPrompts();
  config.activePromptId = config.prompts[0]?.id || null;
  save();
  renderPrompts();
  toast('Default prompts restored');
}

// =============== List rows ===============

function buildRow({ active, title, swatch, sub, onSelect, onEdit, onDelete, confirming }) {
  const row = document.createElement('div');
  row.className = 'group-row' + (active ? ' active' : '');

  const main = document.createElement('button');
  main.type = 'button';
  main.className = 'list-main';
  main.setAttribute('role', 'radio');
  main.setAttribute('aria-checked', String(active));
  main.innerHTML = `
    <span class="radio" aria-hidden="true"></span>
    <span class="list-info">
      <span class="list-title">${swatch ? `<span class="swatch ${swatch}"></span>` : ''}${title}</span>
      <span class="list-sub">${sub}</span>
    </span>
  `;
  main.addEventListener('click', onSelect);
  main.addEventListener('dblclick', onEdit);

  const actions = document.createElement('div');
  actions.className = 'list-actions' + (confirming ? ' confirming' : '');

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'icon-btn';
  editBtn.title = 'Edit';
  editBtn.setAttribute('aria-label', 'Edit');
  editBtn.innerHTML = ICONS.edit;
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    pendingDelete = null;
    onEdit();
  });

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'icon-btn danger' + (confirming ? ' confirm' : '');
  delBtn.title = confirming ? 'Click to confirm' : 'Delete';
  delBtn.setAttribute('aria-label', confirming ? 'Confirm delete' : 'Delete');
  delBtn.innerHTML = confirming ? 'Delete' : ICONS.trash;
  delBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    onDelete();
  });

  actions.append(editBtn, delBtn);
  row.append(main, actions);
  return row;
}

function requestDelete(type, id) {
  if (pendingDelete?.type === type && pendingDelete.id === id) {
    pendingDelete = null;
    if (type === 'model') deleteModel(id);
    else deletePrompt(id);
    return;
  }
  pendingDelete = { type, id };
  renderModels();
  renderPrompts();
  const confirmBtn = document.querySelector('.icon-btn.confirm');
  confirmBtn?.focus();
}

function cancelPendingDelete() {
  if (!pendingDelete) return;
  pendingDelete = null;
  renderModels();
  renderPrompts();
}

// =============== Sheets ===============

function openSheet(id, focusEl) {
  cancelPendingDelete();
  lastFocus = document.activeElement;
  $(id).classList.remove('hidden');
  focusEl?.focus();
}

function openSheetId() {
  return ['model-sheet', 'prompt-sheet'].find((id) => !$(id).classList.contains('hidden'));
}

function closeSheets() {
  $('model-sheet').classList.add('hidden');
  $('prompt-sheet').classList.add('hidden');
  editingModelId = null;
  editingPromptId = null;
  resetModelTest();
  setKeyVisibility(false);
  hideError('model-form-error');
  hideError('prompt-form-error');
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  lastFocus = null;
}

// Keep Tab inside the open sheet, like a native modal.
function trapFocus(e) {
  const id = openSheetId();
  if (!id || e.key !== 'Tab') return;
  const focusable = [...$(id).querySelectorAll('button, input:not([type="hidden"]), textarea, a[href]')]
    .filter((el) => !el.disabled && el.offsetParent !== null);
  if (!focusable.length) return;
  const first = focusable[0];
  const last = focusable[focusable.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && document.activeElement === last) {
    e.preventDefault();
    first.focus();
  }
}

function setKeyVisibility(show) {
  $('model-apikey').type = show ? 'text' : 'password';
  $('toggle-apikey').textContent = show ? 'Hide' : 'Show';
}

// =============== Shortcut recorder ===============

const MODIFIER_NAMES = ['CommandOrControl', 'CmdOrCtrl', 'Command', 'Cmd', 'Meta', 'Super', 'Control', 'Ctrl', 'Alt', 'Option', 'Shift'];

const KEY_SYMBOLS = {
  Up: '↑', Down: '↓', Left: '←', Right: '→', Return: '↩', Enter: '↩', Backspace: '⌫',
  Delete: '⌦', Tab: '⇥', Escape: '⎋', PageUp: '⇞', PageDown: '⇟', Home: '↖', End: '↘', Space: 'Space',
};

const CODE_TO_KEY = {
  Space: 'Space', Enter: 'Return', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: '\'',
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`',
};

function parseAccelerator(accel) {
  const parts = String(accel || '').split('+');
  const has = (...names) => parts.some((p) => names.includes(p));
  return {
    cmd: has('CommandOrControl', 'CmdOrCtrl', 'Command', 'Cmd', 'Meta', 'Super'),
    ctrl: has('Control', 'Ctrl'),
    alt: has('Alt', 'Option'),
    shift: has('Shift'),
    key: parts.find((p) => p && !MODIFIER_NAMES.includes(p)) || '',
  };
}

function displayKey(key) {
  return KEY_SYMBOLS[key] || (key.length === 1 ? key.toUpperCase() : key);
}

// Mac order: ⌃ ⌥ ⇧ ⌘, then the key.
function shortcutParts(accel) {
  const a = parseAccelerator(accel);
  return [a.ctrl && '⌃', a.alt && '⌥', a.shift && '⇧', a.cmd && '⌘', a.key && displayKey(a.key)].filter(Boolean);
}

// Use the physical key (e.code), not e.key: ⌥K types "˚" and ⇧1 types "!".
function keyFromEvent(e) {
  const c = e.code || '';
  if (/^Key[A-Z]$/.test(c)) return c.slice(3);
  if (/^Digit[0-9]$/.test(c)) return c.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(c)) return c;
  if (/^Numpad[0-9]$/.test(c)) return `num${c.slice(6)}`;
  return CODE_TO_KEY[c] || null;
}

function eventMatchesShortcut(e, accel) {
  const a = parseAccelerator(accel);
  const key = keyFromEvent(e);
  return Boolean(key)
    && e.metaKey === a.cmd && e.ctrlKey === a.ctrl && e.altKey === a.alt && e.shiftKey === a.shift
    && key.toLowerCase() === a.key.toLowerCase();
}

function renderKeycaps(root, parts) {
  root.innerHTML = '';
  parts.forEach((part) => {
    const k = document.createElement('kbd');
    k.className = 'kbd';
    k.textContent = part;
    root.appendChild(k);
  });
}

function renderShortcut() {
  if (recordingShortcut) return;
  renderKeycaps($('shortcut-keys'), shortcutParts(config.shortcuts.trigger));
  $('shortcut-btn').setAttribute('aria-label', `Shortcut: ${shortcutParts(config.shortcuts.trigger).join(' ')}. Click to change.`);
  $('shortcut-reset').classList.toggle('hidden', config.shortcuts.trigger === DEFAULT_SHORTCUT);
  $('shortcut-reset').textContent = `Reset to ${shortcutParts(DEFAULT_SHORTCUT).join('')}`;
}

function setShortcutStatus(text, tone = '') {
  clearTimeout(shortcutStatusTimer);
  $('shortcut-status').textContent = text;
  $('shortcut-footnote').className = `group-footnote${tone ? ` is-${tone}` : ''}`;
}

function showRecordingKeys(e) {
  const mods = [e?.ctrlKey && '⌃', e?.altKey && '⌥', e?.shiftKey && '⇧', e?.metaKey && '⌘'].filter(Boolean);
  const root = $('shortcut-keys');
  if (mods.length) renderKeycaps(root, mods);
  else root.innerHTML = '<span class="placeholder">Type shortcut…</span>';
}

function startRecording() {
  if (recordingShortcut) return;
  recordingShortcut = true;
  window.api.suspendShortcuts(true);
  $('shortcut-btn').classList.add('recording');
  showRecordingKeys(null);
  setShortcutStatus('Press the new key combination. Esc cancels.');

  recordHandler = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) {
      showRecordingKeys(e);
      return;
    }
    const hasModifier = e.metaKey || e.ctrlKey || e.altKey;
    if (e.key === 'Escape' && !hasModifier) {
      stopRecording();
      return;
    }
    const key = keyFromEvent(e);
    if (!key) {
      setShortcutStatus('That key can’t be used in a shortcut. Try a letter, number, or F-key.', 'error');
      return;
    }
    if (!hasModifier && !/^F\d+$/.test(key)) {
      setShortcutStatus('Include ⌘, ⌥, or ⌃ so the shortcut doesn’t get in the way of typing.', 'error');
      return;
    }
    const accel = [
      e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'CommandOrControl', key,
    ].filter(Boolean).join('+');
    commitShortcut(accel);
  };
  recordKeyUpHandler = (e) => {
    e.preventDefault();
    showRecordingKeys(e);
  };

  document.addEventListener('keydown', recordHandler, true);
  document.addEventListener('keyup', recordKeyUpHandler, true);
}

function stopRecording({ resume = true } = {}) {
  if (!recordingShortcut) return;
  recordingShortcut = false;
  document.removeEventListener('keydown', recordHandler, true);
  document.removeEventListener('keyup', recordKeyUpHandler, true);
  recordHandler = null;
  recordKeyUpHandler = null;
  if (resume) window.api.suspendShortcuts(false);
  $('shortcut-btn').classList.remove('recording');
  renderShortcut();
  setShortcutStatus('Click the shortcut to record a new one.');
}

async function commitShortcut(accel) {
  // Main registers the new shortcut (or restores the old one) itself.
  stopRecording({ resume: false });
  const result = await window.api.setShortcut(accel);
  if (!result.ok) {
    setShortcutStatus(result.error, 'error');
    return;
  }
  config.shortcuts.trigger = accel;
  renderShortcut();
  renderTutorialKeys();
  setShortcutStatus(`Saved. Press ${shortcutParts(accel).join('')} in any app.`, 'success');
  shortcutStatusTimer = setTimeout(() => setShortcutStatus('Click the shortcut to record a new one.'), 2500);
}

// =============== Onboarding ===============

function setupOnboarding() {
  const root = $('onboarding-provider-picks');
  ONBOARDING_PROVIDERS.forEach((id) => {
    const p = providerById(id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pick';
    btn.dataset.provider = id;
    btn.innerHTML = `<span class="swatch ${swatchFor(id)}"></span>${esc(p.label)}`;
    btn.addEventListener('click', () => chooseOnboardingProvider(id));
    root.appendChild(btn);
  });

  const keyInput = $('onboarding-apikey');
  keyInput.addEventListener('input', updateOnboardingState);
  keyInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finishOnboarding();
  });
  $('toggle-onboarding-key').addEventListener('click', () => {
    const show = keyInput.type === 'password';
    keyInput.type = show ? 'text' : 'password';
    $('toggle-onboarding-key').textContent = show ? 'Hide' : 'Show';
  });
  $('onboarding-continue-btn').addEventListener('click', finishOnboarding);

  $('perm-enable-btn').addEventListener('click', onPermButton);
  $('tutorial-done-btn').addEventListener('click', () => completeOnboarding({ closeWindow: true }));
  $('tutorial-skip-btn').addEventListener('click', () => completeOnboarding({ closeWindow: false }));

  const sample = $('tutorial-sample');
  let sampleDown = null;
  sample.addEventListener('mousedown', (e) => {
    sampleDown = { x: e.clientX, y: e.clientY };
  });
  sample.addEventListener('mouseup', (e) => {
    if (!sampleDown || tutorialBusy || tutorialDone) return;
    const moved = Math.abs(e.clientX - sampleDown.x) + Math.abs(e.clientY - sampleDown.y);
    sampleDown = null;
    if (moved > 4) return;
    const range = document.createRange();
    range.selectNodeContents(sample);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    updateTutorialSelection();
  });

  document.addEventListener('selectionchange', () => {
    if ($('onboarding-tutorial').classList.contains('hidden')) return;
    updateTutorialSelection();
  });
  document.addEventListener('keydown', (e) => {
    if ($('onboarding').classList.contains('hidden') || $('onboarding-tutorial').classList.contains('hidden')) return;
    if (eventMatchesShortcut(e, config.shortcuts.trigger)) {
      e.preventDefault();
      runTutorialSnap();
    }
  });

  window.api.onTutorialShortcut(() => runTutorialSnap());
  window.api.onImproveChunk((text) => {
    if (streamTarget) streamTarget.textContent = text;
  });
}

function isOnboarding() {
  return !$('onboarding').classList.contains('hidden');
}

function chooseOnboardingProvider(id) {
  const p = providerById(id);
  onboardingProvider = id;
  onboardingFailedKey = null;
  document.querySelectorAll('#onboarding-provider-picks .pick').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.provider === id);
  });
  $('onboarding-step-provider').classList.add('done');

  const keyField = $('onboarding-key-field');
  const wasHidden = keyField.classList.contains('hidden');
  keyField.classList.remove('hidden');
  $('onboarding-step-key').classList.remove('step-locked');
  $('onboarding-key-title').textContent = `Paste your ${p.label} API key`;
  const link = $('onboarding-key-link');
  link.href = p.keyUrl;
  link.textContent = `Get your ${p.label} API key ↗`;
  $('onboarding-apikey').placeholder = p.keyPlaceholder;
  $('onboarding-default-hint').textContent = `You’ll start with ${p.preset.name}; change it anytime.`;
  hideError('onboarding-error');
  updateOnboardingState();
  if (wasHidden) $('onboarding-apikey').focus();
}

function updateOnboardingState() {
  const apiKey = $('onboarding-apikey').value.trim();
  const btn = $('onboarding-continue-btn');
  btn.disabled = !(onboardingProvider && apiKey);
  if (!btn.classList.contains('is-busy')) {
    btn.textContent = onboardingFailedKey && apiKey === onboardingFailedKey ? 'Continue Anyway' : 'Continue';
  }
  $('onboarding-step-key').classList.toggle('done', Boolean(apiKey));
}

async function finishOnboarding() {
  if (!onboardingProvider) {
    showError('onboarding-error', 'Choose OpenAI or Anthropic to continue.');
    return;
  }
  const btn = $('onboarding-continue-btn');
  if (btn.classList.contains('is-busy')) return;
  const p = providerById(onboardingProvider);
  const apiKey = $('onboarding-apikey').value.trim();
  if (!apiKey) {
    showError('onboarding-error', 'Paste an API key to continue.');
    $('onboarding-apikey').focus();
    return;
  }

  const model = { name: p.preset.name, provider: p.id, apiKey, baseURL: '', modelId: p.preset.modelId };

  // Check the key now, while the user is still looking at it. Allow
  // continuing anyway so a flaky network never blocks setup.
  if (apiKey !== onboardingFailedKey) {
    btn.classList.add('is-busy');
    btn.innerHTML = '<span class="spinner" aria-hidden="true"></span>Checking key…';
    hideError('onboarding-error');
    const result = await window.api.testModel(model);
    btn.classList.remove('is-busy');
    if (!result.ok) {
      onboardingFailedKey = apiKey;
      updateOnboardingState();
      showError('onboarding-error', `Couldn’t connect: ${result.error}`);
      return;
    }
  }

  const id = 'model_' + Date.now();
  config.models.push({ id, ...model });
  config.activeModelId = id;
  onboardingProvider = null;
  onboardingFailedKey = null;
  await advanceOnboarding('permissions');
}

async function resumeOnboarding() {
  if (config.onboardingComplete || config.onboardingStep === 'done') return false;
  if (!config.models.length) {
    showOnboardingScreen('setup');
    return true;
  }
  const trusted = await window.api.checkAccessibility();
  if (!trusted) {
    showOnboardingScreen('permissions');
    return true;
  }
  if (config.onboardingStep !== 'tutorial') {
    config.onboardingStep = 'tutorial';
    await save();
  }
  showOnboardingScreen('tutorial');
  return true;
}

function showOnboardingScreen(id) {
  $('onboarding').classList.remove('hidden');
  $('app').classList.add('hidden');
  document.body.classList.add('is-onboarding');
  $('onboarding-setup').classList.toggle('hidden', id !== 'setup');
  $('onboarding-permissions').classList.toggle('hidden', id !== 'permissions');
  $('onboarding-tutorial').classList.toggle('hidden', id !== 'tutorial');

  const order = ['setup', 'permissions', 'tutorial'];
  document.querySelectorAll('#onboarding-progress li').forEach((li) => {
    const idx = order.indexOf(li.dataset.step);
    li.classList.toggle('done', idx < order.indexOf(id));
    li.classList.toggle('current', li.dataset.step === id);
    if (li.dataset.step === id) li.setAttribute('aria-current', 'step');
    else li.removeAttribute('aria-current');
  });

  if (id === 'permissions') startPermPoll();
  else stopPermPoll();
  if (id === 'tutorial') startTutorial();
  else window.api.setTutorialActive(false);
}

async function advanceOnboarding(step) {
  config.onboardingStep = step;
  await save();
  if (step === 'permissions') {
    const trusted = await window.api.checkAccessibility();
    if (trusted) {
      await advanceOnboarding('tutorial');
      return;
    }
  }
  showOnboardingScreen(step);
}

function startPermPoll() {
  stopPermPoll();
  updatePermUI().then(() => {
    if ($('onboarding-permissions').classList.contains('hidden')) return;
    if ($('perm-card').classList.contains('is-on')) return;
    permPollTimer = setInterval(updatePermUI, 900);
  });
}

function stopPermPoll() {
  if (permPollTimer) {
    clearInterval(permPollTimer);
    permPollTimer = null;
  }
}

async function updatePermUI() {
  const trusted = await window.api.checkAccessibility();
  const status = $('perm-status');
  const copy = $('perm-copy');
  const btn = $('perm-enable-btn');
  const hint = $('perm-hint');
  $('perm-card').classList.toggle('is-on', trusted);
  if (trusted) {
    status.innerHTML = '<span class="perm-dot"></span>Accessibility is on';
    copy.textContent = 'Restart TextSnap so the permission takes effect.';
    btn.textContent = 'Restart TextSnap';
    hint.textContent = 'This only takes a moment.';
    stopPermPoll();
  } else if (permOpenedSettings) {
    status.innerHTML = '<span class="perm-dot"></span>Waiting for Accessibility';
    copy.textContent = 'Turn TextSnap on in the list, then restart. We’ll pick up here.';
    btn.textContent = 'Restart TextSnap';
    hint.textContent = 'If the switch is already on, restart now.';
  } else {
    status.innerHTML = '<span class="perm-dot"></span>Accessibility is off';
    copy.textContent = 'Open System Settings, find TextSnap, and turn it on. Come back here when you have.';
    btn.textContent = 'Open System Settings';
    hint.textContent = "We'll continue as soon as it's on.";
  }
}

async function onPermButton() {
  if (permOpenedSettings || await window.api.checkAccessibility()) {
    config.onboardingStep = 'tutorial';
    await save();
    await window.api.relaunchApp();
    return;
  }
  permOpenedSettings = true;
  await window.api.promptAccessibility();
  await window.api.openAccessibilitySettings();
  await updatePermUI();
  startPermPoll();
}

function startTutorial() {
  const sample = $('tutorial-sample');
  sample.textContent = TUTORIAL_SAMPLE;
  sample.classList.remove('is-selected', 'is-rewriting', 'is-done', 'nudge');
  tutorialBusy = false;
  tutorialDone = false;
  streamTarget = null;
  $('tutorial-step-select').classList.remove('done');
  $('tutorial-step-shortcut').classList.add('step-locked');
  $('tutorial-step-shortcut').classList.remove('done');
  $('tutorial-step-watch').classList.add('step-locked');
  $('tutorial-step-watch').classList.remove('done');
  $('tutorial-watch-title').textContent = 'Watch it rewrite';
  $('tutorial-done-btn').disabled = true;
  $('menubar-tip').classList.add('hidden');
  $('tutorial-hint').classList.remove('hidden');
  hideError('tutorial-error');
  renderTutorialKeys();
  updateTutorialSelection();
  window.api.setTutorialActive(true);
}

function renderTutorialKeys() {
  renderKeycaps($('tutorial-keys'), shortcutParts(config.shortcuts.trigger));
}

function sampleHasSelection() {
  const sample = $('tutorial-sample');
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.toString().trim()) return false;
  return sample.contains(sel.anchorNode);
}

function updateTutorialSelection() {
  if (tutorialDone || tutorialBusy) return;
  const has = sampleHasSelection();
  $('tutorial-sample').classList.toggle('is-selected', has);
  $('tutorial-step-select').classList.toggle('done', has);
  $('tutorial-step-shortcut').classList.toggle('step-locked', !has);
  $('tutorial-keys').classList.toggle('is-waiting', has);
  setTutorialHint(has ? 'Now press the shortcut.' : 'Select the sentence to begin.');
}

function setTutorialHint(text) {
  $('tutorial-hint').textContent = text;
}

function nudgeSelect() {
  const sample = $('tutorial-sample');
  sample.classList.remove('nudge');
  void sample.offsetWidth;
  sample.classList.add('nudge');
  setTutorialHint('Highlight the sentence first, then press the shortcut.');
}

async function runTutorialSnap() {
  if (tutorialBusy || tutorialDone) return;
  const sample = $('tutorial-sample');
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sample.contains(sel.anchorNode) || !sel.toString().trim()) {
    nudgeSelect();
    return;
  }

  const text = sel.toString();
  const range = sel.getRangeAt(0).cloneRange();
  tutorialBusy = true;
  hideError('tutorial-error');
  $('tutorial-step-select').classList.add('done');
  $('tutorial-step-shortcut').classList.remove('step-locked');
  $('tutorial-step-shortcut').classList.add('done');
  $('tutorial-keys').classList.remove('is-waiting');
  $('tutorial-step-watch').classList.remove('step-locked');
  $('tutorial-watch-title').textContent = 'Rewriting…';
  sample.classList.add('is-rewriting');
  sample.classList.remove('is-selected');
  setTutorialHint('Watch the words change.');

  range.deleteContents();
  const node = document.createTextNode('');
  range.insertNode(node);
  streamTarget = node;
  sel.removeAllRanges();

  try {
    const result = await window.api.improveText(text, { promptId: 'grammar' });
    if (result) node.textContent = result;
    if (!node.textContent.trim()) throw new Error('Empty response');
    finishTutorialSnap();
  } catch (e) {
    tutorialBusy = false;
    streamTarget = null;
    sample.classList.remove('is-rewriting');
    sample.textContent = TUTORIAL_SAMPLE;
    $('tutorial-step-shortcut').classList.remove('done');
    $('tutorial-step-watch').classList.add('step-locked');
    $('tutorial-watch-title').textContent = 'Watch it rewrite';
    const reason = String(e?.message || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    showError('tutorial-error', reason ? `Couldn’t rewrite that. ${reason}` : 'Couldn’t rewrite that. Check your API key and try again.');
    setTutorialHint('Select the text and press the shortcut to retry.');
  }
}

function finishTutorialSnap() {
  tutorialBusy = false;
  tutorialDone = true;
  streamTarget = null;
  const sample = $('tutorial-sample');
  sample.classList.remove('is-rewriting', 'is-selected');
  sample.classList.add('is-done');
  $('tutorial-step-watch').classList.add('done');
  $('tutorial-watch-title').textContent = 'Rewritten';
  $('tutorial-done-btn').disabled = false;
  $('tutorial-hint').classList.add('hidden');
  $('menubar-tip').classList.remove('hidden');
  $('tutorial-skip-btn').classList.add('hidden');
  $('tutorial-done-btn').focus();
}

async function completeOnboarding({ closeWindow }) {
  stopPermPoll();
  window.api.setTutorialActive(false);
  if (loginItem.supported) await setLoginItem($('onboarding-login').checked);
  config.onboardingStep = 'done';
  config.onboardingComplete = true;
  await save();

  if (closeWindow) {
    // Setup is done; get out of the way. The menu bar icon is home now.
    window.close();
    return;
  }
  $('onboarding').classList.add('hidden');
  $('app').classList.remove('hidden');
  document.body.classList.remove('is-onboarding');
  renderAll();
  showPane('general');
  refreshStatus();
  toast('You’re all set');
}

// =============== Global listeners ===============

function setupListeners() {
  document.addEventListener('click', (e) => {
    const link = e.target.closest('[data-external-link]');
    if (link) {
      e.preventDefault();
      window.api.openExternal(link.href);
      return;
    }
    if (recordingShortcut && !e.target.closest('#shortcut-btn')) stopRecording();
    if (pendingDelete && !e.target.closest('.icon-btn.danger')) cancelPendingDelete();
  });

  document.querySelectorAll('[data-close-sheet]').forEach((el) => {
    el.addEventListener('click', closeSheets);
  });

  $('add-model-btn').addEventListener('click', () => openModelSheet(null));
  $('add-prompt-btn').addEventListener('click', () => openPromptSheet(null));
  $('restore-prompts-btn').addEventListener('click', restoreDefaultPrompts);

  $('model-form').addEventListener('submit', (e) => {
    e.preventDefault();
    saveModel();
  });
  $('prompt-form').addEventListener('submit', (e) => {
    e.preventDefault();
    savePrompt();
  });
  $('model-test-btn').addEventListener('click', testModel);
  ['model-apikey', 'model-modelid', 'model-baseurl'].forEach((id) => {
    $(id).addEventListener('input', () => {
      resetModelTest();
      $(id).classList.remove('invalid');
    });
  });
  ['prompt-name', 'prompt-template'].forEach((id) => {
    $(id).addEventListener('input', () => $(id).classList.remove('invalid'));
  });

  $('toggle-apikey').addEventListener('click', () => {
    setKeyVisibility($('model-apikey').type === 'password');
  });

  $('insert-text-token').addEventListener('click', () => {
    const area = $('prompt-template');
    area.setRangeText('{text}', area.selectionStart, area.selectionEnd, 'end');
    area.classList.remove('invalid');
    area.focus();
  });

  $('shortcut-btn').addEventListener('click', () => {
    if (recordingShortcut) stopRecording();
    else startRecording();
  });
  $('shortcut-reset').addEventListener('click', () => commitShortcut(DEFAULT_SHORTCUT));
  $('open-accessibility-btn').addEventListener('click', () => window.api.openAccessibilitySettings());
  $('login-toggle').addEventListener('change', (e) => setLoginItem(e.target.checked));
  $('check-updates-btn').addEventListener('click', () => window.api.checkForUpdates());

  document.addEventListener('keydown', (e) => {
    trapFocus(e);

    if (e.key === 'Escape') {
      if (openSheetId()) {
        e.preventDefault();
        closeSheets();
        return;
      }
      cancelPendingDelete();
    }

    // ⌘↩ saves from anywhere in a sheet (Enter alone already submits from text fields).
    if (e.key === 'Enter' && e.metaKey && openSheetId()) {
      // Also cancels the form's implicit submit so it doesn't save twice.
      e.preventDefault();
      const id = openSheetId();
      if (id === 'model-sheet') saveModel();
      if (id === 'prompt-sheet') savePrompt();
    }

    // ⌘1–3 switch panes, like most Mac settings windows.
    if (e.metaKey && !e.shiftKey && !e.altKey && /^[1-3]$/.test(e.key) && !openSheetId() && !isOnboarding()) {
      e.preventDefault();
      showPane(PANES[Number(e.key) - 1]);
    }
  });

  // Permissions can change in System Settings while we're in the background.
  window.addEventListener('focus', () => {
    if (!isOnboarding()) refreshStatus();
  });
  window.addEventListener('blur', () => {
    if (recordingShortcut) stopRecording();
  });

  window.api.onShowPane((pane) => {
    if (isOnboarding()) return;
    closeSheets();
    showPane(pane);
  });

  // The menu bar menu can switch prompt/model while this window is open.
  window.api.onConfigChanged((next) => {
    config = next;
    if (isOnboarding()) return;
    renderModels();
    renderPrompts();
    renderStatus();
  });
}

// =============== Helpers ===============

function showError(id, message) {
  const el = $(id);
  el.textContent = message;
  el.classList.remove('hidden');
}

function hideError(id) {
  $(id).classList.add('hidden');
}

function clearInvalid(formId) {
  $(formId).querySelectorAll('.invalid').forEach((el) => el.classList.remove('invalid'));
}

function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  // Restart the entrance animation for back-to-back toasts.
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 1800);
}

async function save() {
  await window.api.saveConfig(config);
}

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str ?? '';
  return d.innerHTML;
}

function joinList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

// Escape first, then wrap the literal {text} token so it stands out. Safe: esc() runs first.
function highlightToken(str) {
  return esc(truncate(str, 90)).replace(/\{text\}/g, '<span class="token-static">{text}</span>');
}

function truncate(str, len) {
  const s = str || '';
  return s.length > len ? s.slice(0, len) + '…' : s;
}

document.addEventListener('DOMContentLoaded', init);
