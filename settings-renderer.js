let config = null;
let editingModelId = null;
let editingPromptId = null;
let recordingShortcut = false;
let pendingDelete = null;
let toastTimer = null;
let recordHandler = null;

const PROVIDERS = [
  { preset: 'openai-gpt-5-6-luna', provider: 'openai', label: 'OpenAI', swatch: 'openai' },
  { preset: 'anthropic-sonnet', provider: 'anthropic', label: 'Anthropic', swatch: 'anthropic' },
  { preset: 'google-gemini', provider: 'google', label: 'Google', swatch: 'google' },
  { preset: 'openai-compatible-llama', provider: 'openai-compatible', label: 'Compatible', swatch: 'compatible' },
];

const MODEL_PRESETS = {
  'openai-gpt-5-6-luna': {
    provider: 'openai',
    name: 'GPT-5.6 Luna',
    modelId: 'gpt-5.6-luna',
    baseURL: 'https://api.openai.com/v1',
  },
  'anthropic-sonnet': {
    provider: 'anthropic',
    name: 'Claude Sonnet 4.6',
    modelId: 'claude-sonnet-4-6',
    baseURL: '',
  },
  'google-gemini': {
    provider: 'google',
    name: 'Gemini 3.5 Flash',
    modelId: 'gemini-3.5-flash',
    baseURL: '',
  },
  'openai-compatible-llama': {
    provider: 'openai-compatible',
    name: 'Llama 3.3 70B',
    modelId: 'llama-3.3-70b-versatile',
    baseURL: '',
  },
};

const PROVIDER_LABELS = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  'openai-compatible': 'Compatible',
};

const ICONS = {
  edit: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M10.4 3.1 12.9 5.6M3 13l.8-3.3L10.8 2.7a1.7 1.7 0 0 1 2.5 2.4L6.3 12.2 3 13Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3.5 4.5h9M6 4.5V3h4v1.5M4.5 4.5l.6 8.2a1 1 0 0 0 1 .8h4a1 1 0 0 0 1-.8l.5-8.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>',
};

async function init() {
  config = await window.api.getConfig();
  renderProviderPicks(document.getElementById('model-provider-picks'), { selectable: true });
  renderProviderPicks(document.getElementById('empty-provider-picks'), { selectable: false });
  setupNav();
  renderAll();
  setupListeners();
  renderShortcut();
}

function renderAll() {
  renderModels();
  renderPrompts();
  updateSetupBanners();
}

function setupNav() {
  document.querySelectorAll('.nav-item').forEach((item) => {
    item.addEventListener('click', () => showPane(item.dataset.pane));
  });
}

function showPane(id) {
  document.querySelectorAll('.nav-item').forEach((t) => {
    t.classList.toggle('active', t.dataset.pane === id);
  });
  document.querySelectorAll('.pane').forEach((p) => {
    p.classList.toggle('active', p.id === `pane-${id}`);
  });
}

function updateSetupBanners() {
  const needsModel = !config.models.length;
  document.getElementById('setup-banner-prompts').classList.toggle('hidden', !needsModel);
  document.getElementById('setup-banner-general').classList.toggle('hidden', !needsModel);
}

function renderProviderPicks(root, { selectable }) {
  root.innerHTML = '';
  PROVIDERS.forEach((p) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pick';
    btn.dataset.preset = p.preset;
    btn.dataset.provider = p.provider;
    btn.innerHTML = `<span class="swatch ${p.swatch}"></span>${p.label}`;
    btn.addEventListener('click', () => {
      if (selectable) {
        selectProvider(p.preset, { applyPreset: !editingModelId });
      } else {
        showPane('models');
        openModelSheet(null, p.preset);
      }
    });
    root.appendChild(btn);
  });
}

function selectProvider(presetId, { applyPreset }) {
  const preset = MODEL_PRESETS[presetId];
  if (!preset) return;
  document.getElementById('model-preset').value = presetId;
  document.getElementById('model-provider').value = preset.provider;
  document.querySelectorAll('#model-provider-picks .pick').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === presetId);
  });
  if (applyPreset) applyModelPreset(presetId);
  updateBaseUrlVisibility();
}

function syncProviderTiles(provider) {
  const match = PROVIDERS.find((p) => p.provider === provider);
  document.getElementById('model-provider').value = provider;
  document.getElementById('model-preset').value = match?.preset || 'custom';
  document.querySelectorAll('#model-provider-picks .pick').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.provider === provider);
  });
  updateBaseUrlVisibility();
}

function applyModelPreset(presetId) {
  const preset = MODEL_PRESETS[presetId];
  if (!preset) return;
  document.getElementById('model-name').value = preset.name;
  document.getElementById('model-modelid').value = preset.modelId;
  document.getElementById('model-baseurl').value = preset.baseURL;
}

function updateBaseUrlVisibility() {
  const provider = document.getElementById('model-provider').value;
  const row = document.getElementById('baseurl-row');
  row.style.display = (provider === 'openai-compatible' || provider === 'openai') ? '' : 'none';
}

function renderModels() {
  const list = document.getElementById('models-list');
  const empty = document.getElementById('models-empty');
  list.innerHTML = '';

  const hasModels = config.models.length > 0;
  empty.classList.toggle('hidden', hasModels);
  list.classList.toggle('hidden', !hasModels);
  document.getElementById('add-model-btn').classList.toggle('hidden', !hasModels);

  if (!hasModels) return;

  config.models.forEach((m) => {
    list.appendChild(buildRow({
      active: m.id === config.activeModelId,
      title: m.name,
      sub: `${PROVIDER_LABELS[m.provider] || m.provider} · ${m.modelId}`,
      onSelect: () => {
        if (config.activeModelId === m.id) return;
        config.activeModelId = m.id;
        save();
        renderModels();
        toast(`${m.name} is in use`);
      },
      onEdit: () => openModelSheet(m.id),
      onDelete: () => requestDelete('model', m.id),
      confirming: pendingDelete?.type === 'model' && pendingDelete.id === m.id,
    }));
  });
}

function renderPrompts() {
  const list = document.getElementById('prompts-list');
  const empty = document.getElementById('prompts-empty');
  list.innerHTML = '';

  const hasPrompts = config.prompts.length > 0;
  empty.classList.toggle('hidden', hasPrompts);
  list.classList.toggle('hidden', !hasPrompts);

  if (!hasPrompts) return;

  config.prompts.forEach((p) => {
    list.appendChild(buildRow({
      active: p.id === config.activePromptId,
      title: p.name,
      sub: p.system || p.template.replace(/\s+/g, ' '),
      onSelect: () => {
        if (config.activePromptId === p.id) return;
        config.activePromptId = p.id;
        save();
        renderPrompts();
        toast(`${p.name} is in use`);
      },
      onEdit: () => openPromptSheet(p.id),
      onDelete: () => requestDelete('prompt', p.id),
      confirming: pendingDelete?.type === 'prompt' && pendingDelete.id === p.id,
    }));
  });
}

function buildRow({ active, title, sub, onSelect, onEdit, onDelete, confirming }) {
  const row = document.createElement('div');
  row.className = 'row' + (active ? ' active' : '');

  const main = document.createElement('button');
  main.type = 'button';
  main.className = 'row-main';
  main.innerHTML = `
    <span class="radio" aria-hidden="true"></span>
    <span class="row-info">
      <span class="row-title">${esc(title)}</span>
      <span class="row-sub">${esc(truncate(sub, 72))}</span>
    </span>
  `;
  main.addEventListener('click', onSelect);

  const actions = document.createElement('div');
  actions.className = 'row-actions';

  const editBtn = document.createElement('button');
  editBtn.type = 'button';
  editBtn.className = 'icon-btn';
  editBtn.title = 'Edit';
  editBtn.innerHTML = ICONS.edit;
  editBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    pendingDelete = null;
    onEdit();
  });

  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'icon-btn danger' + (confirming ? ' confirm' : '');
  delBtn.title = confirming ? 'Click again to delete' : 'Delete';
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
    if (type === 'model') deleteModel(id);
    else deletePrompt(id);
    pendingDelete = null;
    return;
  }
  pendingDelete = { type, id };
  if (type === 'model') renderModels();
  else renderPrompts();
}

function deleteModel(id) {
  const removed = config.models.find((m) => m.id === id);
  config.models = config.models.filter((m) => m.id !== id);
  if (config.activeModelId === id) {
    config.activeModelId = config.models[0]?.id || null;
  }
  save();
  renderAll();
  toast(removed ? `Removed ${removed.name}` : 'Removed model');
}

function deletePrompt(id) {
  const removed = config.prompts.find((p) => p.id === id);
  config.prompts = config.prompts.filter((p) => p.id !== id);
  if (config.activePromptId === id) {
    config.activePromptId = config.prompts[0]?.id || null;
  }
  save();
  renderPrompts();
  toast(removed ? `Removed ${removed.name}` : 'Removed prompt');
}

function openSheet(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeSheets() {
  document.getElementById('model-sheet').classList.add('hidden');
  document.getElementById('prompt-sheet').classList.add('hidden');
  editingModelId = null;
  editingPromptId = null;
  setKeyVisibility(false);
  hideError('model-form-error');
  hideError('prompt-form-error');
}

function openModelSheet(id, presetId = 'openai-gpt-5-6-luna') {
  hideError('model-form-error');
  setKeyVisibility(false);
  if (id) {
    const m = config.models.find((x) => x.id === id);
    if (!m) return;
    editingModelId = id;
    document.getElementById('model-form-title').textContent = 'Edit model';
    document.getElementById('model-name').value = m.name;
    document.getElementById('model-apikey').value = m.apiKey;
    document.getElementById('model-baseurl').value = m.baseURL || '';
    document.getElementById('model-modelid').value = m.modelId;
    syncProviderTiles(m.provider);
  } else {
    editingModelId = null;
    document.getElementById('model-form-title').textContent = 'Add model';
    document.getElementById('model-apikey').value = '';
    selectProvider(presetId, { applyPreset: true });
  }
  openSheet('model-sheet');
  document.getElementById('model-apikey').focus();
}

function openPromptSheet(id) {
  hideError('prompt-form-error');
  if (id) {
    const p = config.prompts.find((x) => x.id === id);
    if (!p) return;
    editingPromptId = id;
    document.getElementById('prompt-form-title').textContent = 'Edit prompt';
    document.getElementById('prompt-name').value = p.name;
    document.getElementById('prompt-system').value = p.system || '';
    document.getElementById('prompt-template').value = p.template;
  } else {
    editingPromptId = null;
    document.getElementById('prompt-form-title').textContent = 'Add prompt';
    document.getElementById('prompt-name').value = '';
    document.getElementById('prompt-system').value = '';
    document.getElementById('prompt-template').value = '{text}';
  }
  openSheet('prompt-sheet');
  document.getElementById('prompt-name').focus();
}

function saveModel() {
  const name = document.getElementById('model-name').value.trim();
  const provider = document.getElementById('model-provider').value;
  const apiKey = document.getElementById('model-apikey').value.trim();
  const baseURL = document.getElementById('model-baseurl').value.trim();
  const modelId = document.getElementById('model-modelid').value.trim();

  if (!name || !apiKey || !modelId) {
    showError('model-form-error', 'Name, API key, and model ID are required.');
    return;
  }

  const wasEdit = Boolean(editingModelId);
  if (wasEdit) {
    const m = config.models.find((x) => x.id === editingModelId);
    if (m) Object.assign(m, { name, provider, apiKey, baseURL, modelId });
  } else {
    const id = 'model_' + Date.now();
    config.models.push({ id, name, provider, apiKey, baseURL, modelId });
    if (!config.activeModelId) config.activeModelId = id;
  }

  save();
  renderAll();
  closeSheets();
  toast(wasEdit ? 'Model updated' : `${name} added`);
}

function savePrompt() {
  const name = document.getElementById('prompt-name').value.trim();
  const system = document.getElementById('prompt-system').value.trim();
  const template = document.getElementById('prompt-template').value.trim();

  if (!name || !template) {
    showError('prompt-form-error', 'Name and user template are required.');
    return;
  }
  if (!template.includes('{text}')) {
    showError('prompt-form-error', 'Template must include {text} where the selection goes.');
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
  toast(wasEdit ? 'Prompt updated' : `${name} added`);
}

function setupListeners() {
  document.querySelectorAll('[data-external-link]').forEach((link) => {
    link.addEventListener('click', async (e) => {
      e.preventDefault();
      await window.api.openExternal(link.href);
    });
  });

  document.querySelectorAll('[data-goto]').forEach((btn) => {
    btn.addEventListener('click', () => showPane(btn.dataset.goto));
  });

  document.querySelectorAll('[data-close-sheet]').forEach((el) => {
    el.addEventListener('click', closeSheets);
  });

  document.getElementById('add-model-btn').addEventListener('click', () => openModelSheet(null));
  document.getElementById('model-save-btn').addEventListener('click', saveModel);
  document.getElementById('add-prompt-btn').addEventListener('click', () => openPromptSheet(null));
  document.getElementById('prompt-save-btn').addEventListener('click', savePrompt);

  document.getElementById('toggle-apikey').addEventListener('click', () => {
    const input = document.getElementById('model-apikey');
    setKeyVisibility(input.type === 'password');
  });

  document.getElementById('insert-text-token').addEventListener('click', () => {
    const area = document.getElementById('prompt-template');
    const token = '{text}';
    if (!area.value.includes(token)) {
      const start = area.selectionStart;
      area.setRangeText(token, start, area.selectionEnd, 'end');
    }
    area.focus();
  });

  document.getElementById('shortcut-btn').addEventListener('click', startRecording);
  document.getElementById('open-accessibility-btn').addEventListener('click', () => {
    window.api.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (recordingShortcut) {
        stopRecording(false);
        return;
      }
      if (!document.getElementById('model-sheet').classList.contains('hidden') ||
          !document.getElementById('prompt-sheet').classList.contains('hidden')) {
        closeSheets();
      }
      if (pendingDelete) {
        pendingDelete = null;
        renderModels();
        renderPrompts();
      }
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      if (!document.getElementById('model-sheet').classList.contains('hidden')) saveModel();
      if (!document.getElementById('prompt-sheet').classList.contains('hidden')) savePrompt();
    }
  });

  document.addEventListener('click', (e) => {
    if (!pendingDelete) return;
    if (e.target.closest('.icon-btn.danger')) return;
    pendingDelete = null;
    renderModels();
    renderPrompts();
  });
}

function setKeyVisibility(show) {
  const input = document.getElementById('model-apikey');
  const btn = document.getElementById('toggle-apikey');
  input.type = show ? 'text' : 'password';
  btn.textContent = show ? 'Hide' : 'Show';
}

function renderShortcut() {
  const keys = document.getElementById('shortcut-keys');
  keys.innerHTML = '';
  shortcutParts(config.shortcuts.trigger).forEach((part) => {
    const k = document.createElement('span');
    k.className = 'kbd';
    k.textContent = part;
    keys.appendChild(k);
  });
}

function shortcutParts(accel) {
  return accel.split('+').map((part) => {
    if (part === 'CommandOrControl' || part === 'Command' || part === 'Cmd') return '⌘';
    if (part === 'Control' || part === 'Ctrl') return '⌃';
    if (part === 'Alt' || part === 'Option') return '⌥';
    if (part === 'Shift') return '⇧';
    if (part === 'Space') return 'Space';
    return part.length === 1 ? part.toUpperCase() : part;
  });
}

function startRecording() {
  if (recordingShortcut) return;
  recordingShortcut = true;
  const btn = document.getElementById('shortcut-btn');
  const status = document.getElementById('shortcut-status');
  btn.classList.add('recording');
  status.textContent = 'Press a key combination… Esc to cancel';

  recordHandler = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
    if (e.key === 'Escape') {
      stopRecording(false);
      return;
    }

    const parts = [];
    if (e.metaKey || e.ctrlKey) parts.push('CommandOrControl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');

    let key = e.key;
    if (key === ' ') key = 'Space';
    else if (key.length === 1) key = key.toUpperCase();
    parts.push(key);

    config.shortcuts.trigger = parts.join('+');
    save();
    stopRecording(true);
  };

  document.addEventListener('keydown', recordHandler, true);
}

function stopRecording(saved) {
  recordingShortcut = false;
  if (recordHandler) {
    document.removeEventListener('keydown', recordHandler, true);
    recordHandler = null;
  }
  document.getElementById('shortcut-btn').classList.remove('recording');
  renderShortcut();
  document.getElementById('shortcut-status').textContent = saved ? 'Saved' : 'Click to change';
  if (saved) {
    setTimeout(() => {
      if (!recordingShortcut) {
        document.getElementById('shortcut-status').textContent = 'Click to change';
      }
    }, 1200);
  }
}

function showError(id, message) {
  const el = document.getElementById(id);
  el.textContent = message;
  el.classList.remove('hidden');
}

function hideError(id) {
  document.getElementById(id).classList.add('hidden');
}

function toast(message) {
  const el = document.getElementById('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 1600);
}

async function save() {
  await window.api.saveConfig(config);
}

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str ?? '';
  return d.innerHTML;
}

function truncate(str, len) {
  const s = str || '';
  return s.length > len ? s.slice(0, len) + '…' : s;
}

document.addEventListener('DOMContentLoaded', init);
