let config = null;
let editingModelId = null;
let editingPromptId = null;
let recordingShortcut = false;

const MODEL_PRESETS = {
  'openai-gpt-5-5': {
    provider: 'openai',
    name: 'GPT-5.5',
    modelId: 'gpt-5.5',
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

async function init() {
  config = await window.api.getConfig();
  setupTabs();
  renderModels();
  renderPrompts();
  loadGeneral();
  setupListeners();
}

// --------------- Tabs ---------------

function setupTabs() {
  document.querySelectorAll('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => t.classList.remove('active'));
      document.querySelectorAll('.tab-content').forEach((c) => c.classList.remove('active'));
      tab.classList.add('active');
      document.getElementById(`tab-${tab.dataset.tab}`).classList.add('active');
    });
  });
}

// --------------- Models ---------------

function renderModels() {
  const list = document.getElementById('models-list');
  list.innerHTML = '';

  if (!config.models.length) {
    list.innerHTML = '<p class="empty-hint">No models configured yet. Add one to get started.</p>';
    return;
  }

  config.models.forEach((m) => {
    const item = document.createElement('div');
    item.className = 'list-item';
    if (m.id === config.activeModelId) item.classList.add('active');

    const providerLabels = {
      openai: 'OpenAI',
      anthropic: 'Anthropic',
      google: 'Google',
      'openai-compatible': 'Compatible',
    };

    item.innerHTML = `
      <div class="list-item-info">
        <span class="list-item-name">${esc(m.name)}</span>
        <span class="list-item-meta">${providerLabels[m.provider] || m.provider} · ${esc(m.modelId)}</span>
      </div>
      <div class="list-item-actions">
        <button class="tiny-btn use-btn" data-id="${m.id}" title="Set as active">${m.id === config.activeModelId ? '✓ Active' : 'Use'}</button>
        <button class="tiny-btn edit-btn" data-id="${m.id}" title="Edit">Edit</button>
        <button class="tiny-btn del-btn" data-id="${m.id}" title="Delete">×</button>
      </div>
    `;
    list.appendChild(item);
  });

  list.querySelectorAll('.use-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      config.activeModelId = btn.dataset.id;
      save();
      renderModels();
    }),
  );

  list.querySelectorAll('.edit-btn').forEach((btn) =>
    btn.addEventListener('click', () => editModel(btn.dataset.id)),
  );

  list.querySelectorAll('.del-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      config.models = config.models.filter((m) => m.id !== btn.dataset.id);
      if (config.activeModelId === btn.dataset.id) {
        config.activeModelId = config.models[0]?.id || null;
      }
      save();
      renderModels();
    }),
  );
}

function editModel(id) {
  const m = config.models.find((x) => x.id === id);
  if (!m) return;
  editingModelId = id;
  document.getElementById('model-form-title').textContent = 'Edit Model';
  document.getElementById('model-preset').value = 'custom';
  document.getElementById('model-name').value = m.name;
  document.getElementById('model-provider').value = m.provider;
  document.getElementById('model-apikey').value = m.apiKey;
  document.getElementById('model-baseurl').value = m.baseURL || '';
  document.getElementById('model-modelid').value = m.modelId;
  document.getElementById('model-form').classList.remove('hidden');
  updateBaseUrlVisibility();
}

function updateBaseUrlVisibility() {
  const provider = document.getElementById('model-provider').value;
  const row = document.getElementById('baseurl-row');
  row.style.display = (provider === 'openai-compatible' || provider === 'openai') ? '' : 'none';
}

function applyModelPreset(presetId) {
  const preset = MODEL_PRESETS[presetId];
  if (!preset) return;
  document.getElementById('model-provider').value = preset.provider;
  document.getElementById('model-name').value = preset.name;
  document.getElementById('model-modelid').value = preset.modelId;
  document.getElementById('model-baseurl').value = preset.baseURL;
  updateBaseUrlVisibility();
}

function setupListeners() {
  document.querySelectorAll('[data-external-link]').forEach((link) => {
    link.addEventListener('click', async (e) => {
      e.preventDefault();
      await window.api.openExternal(link.href);
    });
  });

  document.getElementById('add-model-btn').addEventListener('click', () => {
    editingModelId = null;
    document.getElementById('model-form-title').textContent = 'Add Model';
    document.getElementById('model-preset').value = 'openai-gpt-5-5';
    document.getElementById('model-apikey').value = '';
    applyModelPreset('openai-gpt-5-5');
    document.getElementById('model-form').classList.remove('hidden');
    updateBaseUrlVisibility();
  });

  document.getElementById('model-preset').addEventListener('change', (e) => {
    const presetId = e.target.value;
    if (presetId !== 'custom') {
      applyModelPreset(presetId);
    }
  });

  document.getElementById('model-provider').addEventListener('change', updateBaseUrlVisibility);
  document.getElementById('model-provider').addEventListener('change', () => {
    if (!editingModelId) document.getElementById('model-preset').value = 'custom';
  });
  document.getElementById('model-name').addEventListener('input', () => {
    if (!editingModelId) document.getElementById('model-preset').value = 'custom';
  });
  document.getElementById('model-modelid').addEventListener('input', () => {
    if (!editingModelId) document.getElementById('model-preset').value = 'custom';
  });
  document.getElementById('model-baseurl').addEventListener('input', () => {
    if (!editingModelId) document.getElementById('model-preset').value = 'custom';
  });

  document.getElementById('model-save-btn').addEventListener('click', () => {
    const name = document.getElementById('model-name').value.trim();
    const provider = document.getElementById('model-provider').value;
    const apiKey = document.getElementById('model-apikey').value.trim();
    const baseURL = document.getElementById('model-baseurl').value.trim();
    const modelId = document.getElementById('model-modelid').value.trim();

    if (!name || !apiKey || !modelId) {
      alert('Please fill in Name, API Key, and Model ID.');
      return;
    }

    if (editingModelId) {
      const m = config.models.find((x) => x.id === editingModelId);
      if (m) Object.assign(m, { name, provider, apiKey, baseURL, modelId });
    } else {
      const id = 'model_' + Date.now();
      config.models.push({ id, name, provider, apiKey, baseURL, modelId });
      if (!config.activeModelId) config.activeModelId = id;
    }

    save();
    renderModels();
    document.getElementById('model-form').classList.add('hidden');
    editingModelId = null;
  });

  document.getElementById('model-cancel-btn').addEventListener('click', () => {
    document.getElementById('model-form').classList.add('hidden');
    editingModelId = null;
  });

  // Prompts
  document.getElementById('add-prompt-btn').addEventListener('click', () => {
    editingPromptId = null;
    document.getElementById('prompt-form-title').textContent = 'Add Prompt';
    document.getElementById('prompt-name').value = '';
    document.getElementById('prompt-system').value = '';
    document.getElementById('prompt-template').value = '';
    document.getElementById('prompt-form').classList.remove('hidden');
  });

  document.getElementById('prompt-save-btn').addEventListener('click', () => {
    const name = document.getElementById('prompt-name').value.trim();
    const system = document.getElementById('prompt-system').value.trim();
    const template = document.getElementById('prompt-template').value.trim();

    if (!name || !template) {
      alert('Please fill in Name and User Template.');
      return;
    }
    if (!template.includes('{text}')) {
      alert('Template must include {text} placeholder.');
      return;
    }

    if (editingPromptId) {
      const p = config.prompts.find((x) => x.id === editingPromptId);
      if (p) Object.assign(p, { name, system, template });
    } else {
      const id = 'prompt_' + Date.now();
      config.prompts.push({ id, name, system, template });
    }

    save();
    renderPrompts();
    document.getElementById('prompt-form').classList.add('hidden');
    editingPromptId = null;
  });

  document.getElementById('prompt-cancel-btn').addEventListener('click', () => {
    document.getElementById('prompt-form').classList.add('hidden');
    editingPromptId = null;
  });

  // General
  document.getElementById('record-shortcut-btn').addEventListener('click', startRecording);
  document.getElementById('save-general-btn').addEventListener('click', saveGeneral);
}

// --------------- Prompts ---------------

function renderPrompts() {
  const list = document.getElementById('prompts-list');
  list.innerHTML = '';

  config.prompts.forEach((p) => {
    const item = document.createElement('div');
    item.className = 'list-item';
    if (p.id === config.activePromptId) item.classList.add('active');

    item.innerHTML = `
      <div class="list-item-info">
        <span class="list-item-name">${esc(p.name)}</span>
        <span class="list-item-meta">${esc(truncate(p.template, 60))}</span>
      </div>
      <div class="list-item-actions">
        <button class="tiny-btn use-btn" data-id="${p.id}" title="Set as default">${p.id === config.activePromptId ? '✓ Active' : 'Use'}</button>
        <button class="tiny-btn edit-btn" data-id="${p.id}">Edit</button>
        <button class="tiny-btn del-btn" data-id="${p.id}">×</button>
      </div>
    `;
    list.appendChild(item);
  });

  list.querySelectorAll('.use-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      config.activePromptId = btn.dataset.id;
      save();
      renderPrompts();
    }),
  );

  list.querySelectorAll('.edit-btn').forEach((btn) =>
    btn.addEventListener('click', () => editPrompt(btn.dataset.id)),
  );

  list.querySelectorAll('.del-btn').forEach((btn) =>
    btn.addEventListener('click', () => {
      config.prompts = config.prompts.filter((p) => p.id !== btn.dataset.id);
      if (config.activePromptId === btn.dataset.id) {
        config.activePromptId = config.prompts[0]?.id || null;
      }
      save();
      renderPrompts();
    }),
  );
}

function editPrompt(id) {
  const p = config.prompts.find((x) => x.id === id);
  if (!p) return;
  editingPromptId = id;
  document.getElementById('prompt-form-title').textContent = 'Edit Prompt';
  document.getElementById('prompt-name').value = p.name;
  document.getElementById('prompt-system').value = p.system || '';
  document.getElementById('prompt-template').value = p.template;
  document.getElementById('prompt-form').classList.remove('hidden');
}

// --------------- General ---------------

function loadGeneral() {
  document.getElementById('shortcut-input').value = config.shortcuts.trigger;
}

function startRecording() {
  recordingShortcut = true;
  const input = document.getElementById('shortcut-input');
  const btn = document.getElementById('record-shortcut-btn');
  input.value = 'Press shortcut…';
  btn.textContent = 'Recording…';
  btn.disabled = true;

  function handler(e) {
    e.preventDefault();
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;

    const parts = [];
    if (e.metaKey || e.ctrlKey) parts.push('CommandOrControl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');

    let key = e.key;
    if (key === ' ') key = 'Space';
    else if (key.length === 1) key = key.toUpperCase();
    parts.push(key);

    input.value = parts.join('+');
    btn.textContent = 'Record';
    btn.disabled = false;
    recordingShortcut = false;
    document.removeEventListener('keydown', handler, true);
  }

  document.addEventListener('keydown', handler, true);
}

function saveGeneral() {
  config.shortcuts.trigger = document.getElementById('shortcut-input').value;
  save();
  const btn = document.getElementById('save-general-btn');
  btn.textContent = 'Saved!';
  setTimeout(() => { btn.textContent = 'Save'; }, 1200);
}

// --------------- Helpers ---------------

async function save() {
  await window.api.saveConfig(config);
}

function esc(str) {
  const d = document.createElement('div');
  d.textContent = str;
  return d.innerHTML;
}

function truncate(str, len) {
  return str.length > len ? str.slice(0, len) + '…' : str;
}

document.addEventListener('DOMContentLoaded', init);
