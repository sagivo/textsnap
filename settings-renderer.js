let config = null;
let editingModelId = null;
let editingPromptId = null;
let recordingShortcut = false;
let pendingDelete = null;
let toastTimer = null;
let recordHandler = null;
let onboardingPreset = null;
let permPollTimer = null;
let permOpenedSettings = false;
let tutorialBusy = false;
let tutorialDone = false;
let streamTarget = null;

const TUTORIAL_SAMPLE = 'lets meet tommorow at 3, i think itll work out good.';

const ONBOARDING_PROVIDERS = ['openai-gpt-5-6-luna', 'anthropic-sonnet'];

const ONBOARDING_KEY_HINTS = {
  openai: { label: 'OpenAI', url: 'https://platform.openai.com/api-keys', placeholder: 'sk-…' },
  anthropic: { label: 'Anthropic', url: 'https://console.anthropic.com/settings/keys', placeholder: 'sk-ant-…' },
};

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
    name: 'Claude Sonnet 5',
    modelId: 'claude-sonnet-5',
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
  setupOnboarding();
  await resumeOnboarding();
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

function setupOnboarding() {
  const root = document.getElementById('onboarding-provider-picks');
  ONBOARDING_PROVIDERS.forEach((presetId) => {
    const p = PROVIDERS.find((x) => x.preset === presetId);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pick';
    btn.dataset.preset = presetId;
    btn.innerHTML = `<span class="swatch ${p.swatch}"></span>${p.label}`;
    btn.addEventListener('click', () => chooseOnboardingProvider(presetId));
    root.appendChild(btn);
  });

  const keyInput = document.getElementById('onboarding-apikey');
  keyInput.addEventListener('input', updateOnboardingState);
  keyInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finishOnboarding();
  });
  document.getElementById('toggle-onboarding-key').addEventListener('click', () => {
    const show = keyInput.type === 'password';
    keyInput.type = show ? 'text' : 'password';
    document.getElementById('toggle-onboarding-key').textContent = show ? 'Hide' : 'Show';
  });
  document.getElementById('onboarding-continue-btn').addEventListener('click', finishOnboarding);

  document.getElementById('perm-enable-btn').addEventListener('click', onPermButton);
  document.getElementById('tutorial-done-btn').addEventListener('click', completeOnboarding);
  document.getElementById('tutorial-skip-btn').addEventListener('click', completeOnboarding);

  const sample = document.getElementById('tutorial-sample');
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
    if (document.getElementById('onboarding-tutorial').classList.contains('hidden')) return;
    updateTutorialSelection();
  });
  document.addEventListener('keydown', (e) => {
    if (document.getElementById('onboarding-tutorial').classList.contains('hidden')) return;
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

function chooseOnboardingProvider(presetId) {
  const preset = MODEL_PRESETS[presetId];
  if (!preset) return;
  onboardingPreset = presetId;
  document.querySelectorAll('#onboarding-provider-picks .pick').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.preset === presetId);
  });
  document.getElementById('onboarding-step-provider').classList.add('done');

  const hint = ONBOARDING_KEY_HINTS[preset.provider] || ONBOARDING_KEY_HINTS.openai;
  const keyField = document.getElementById('onboarding-key-field');
  const wasHidden = keyField.classList.contains('hidden');
  keyField.classList.remove('hidden');
  document.getElementById('onboarding-step-key').classList.remove('step-locked');
  document.getElementById('onboarding-key-title').textContent = `Paste your ${hint.label} key`;
  const link = document.getElementById('onboarding-key-link');
  link.href = hint.url;
  link.textContent = `Get your ${hint.label} key ↗`;
  document.getElementById('onboarding-apikey').placeholder = hint.placeholder;
  document.getElementById('onboarding-default-hint').textContent =
    `${preset.name} becomes your default model — change it anytime.`;
  hideError('onboarding-error');
  updateOnboardingState();
  if (wasHidden) document.getElementById('onboarding-apikey').focus();
}

function updateOnboardingState() {
  const apiKey = document.getElementById('onboarding-apikey').value.trim();
  const ready = Boolean(onboardingPreset && apiKey);
  document.getElementById('onboarding-continue-btn').disabled = !ready;
  document.getElementById('onboarding-step-key').classList.toggle('done', Boolean(apiKey));
}

async function finishOnboarding() {
  if (!onboardingPreset) {
    showError('onboarding-error', 'Choose OpenAI or Anthropic to continue.');
    return;
  }
  const preset = MODEL_PRESETS[onboardingPreset];
  const apiKey = document.getElementById('onboarding-apikey').value.trim();
  if (!apiKey) {
    showError('onboarding-error', 'Paste an API key to continue.');
    document.getElementById('onboarding-apikey').focus();
    return;
  }

  const id = 'model_' + Date.now();
  config.models.push({
    id,
    name: preset.name,
    provider: preset.provider,
    apiKey,
    baseURL: preset.baseURL,
    modelId: preset.modelId,
  });
  config.activeModelId = id;
  onboardingPreset = null;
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
  document.getElementById('onboarding-setup').classList.toggle('hidden', id !== 'setup');
  document.getElementById('onboarding-permissions').classList.toggle('hidden', id !== 'permissions');
  document.getElementById('onboarding-tutorial').classList.toggle('hidden', id !== 'tutorial');
  document.querySelector('.sidebar').classList.add('hidden');
  showPane('onboarding');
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
    showOnboardingScreen('permissions');
    return;
  }
  showOnboardingScreen(step);
}

function startPermPoll() {
  stopPermPoll();
  updatePermUI().then(() => {
    if (document.getElementById('onboarding-permissions').classList.contains('hidden')) return;
    if (document.getElementById('perm-card').classList.contains('is-on')) return;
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
  const card = document.getElementById('perm-card');
  const status = document.getElementById('perm-status');
  const copy = document.getElementById('perm-copy');
  const btn = document.getElementById('perm-enable-btn');
  const hint = document.getElementById('perm-hint');
  card.classList.toggle('is-on', trusted);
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
  const sample = document.getElementById('tutorial-sample');
  sample.textContent = TUTORIAL_SAMPLE;
  sample.classList.remove('is-selected', 'is-rewriting', 'is-done', 'nudge');
  tutorialBusy = false;
  tutorialDone = false;
  streamTarget = null;
  document.getElementById('tutorial-step-select').classList.remove('done');
  document.getElementById('tutorial-step-shortcut').classList.add('step-locked');
  document.getElementById('tutorial-step-shortcut').classList.remove('done');
  document.getElementById('tutorial-step-watch').classList.add('step-locked');
  document.getElementById('tutorial-step-watch').classList.remove('done');
  document.getElementById('tutorial-watch-title').textContent = 'Watch it rewrite';
  document.getElementById('tutorial-done-btn').disabled = true;
  hideError('tutorial-error');
  renderTutorialKeys();
  updateTutorialSelection();
  window.api.setTutorialActive(true);
}

function renderTutorialKeys() {
  const root = document.getElementById('tutorial-keys');
  root.innerHTML = '';
  shortcutParts(config.shortcuts.trigger).forEach((part) => {
    const k = document.createElement('span');
    k.className = 'kbd';
    k.textContent = part;
    root.appendChild(k);
  });
}

function sampleHasSelection() {
  const sample = document.getElementById('tutorial-sample');
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sel.toString().trim()) return false;
  return sample.contains(sel.anchorNode);
}

function updateTutorialSelection() {
  if (tutorialDone || tutorialBusy) return;
  const has = sampleHasSelection();
  document.getElementById('tutorial-sample').classList.toggle('is-selected', has);
  document.getElementById('tutorial-step-select').classList.toggle('done', has);
  document.getElementById('tutorial-step-shortcut').classList.toggle('step-locked', !has);
  document.getElementById('tutorial-keys').classList.toggle('is-waiting', has);
  setTutorialHint(has ? 'Now press the shortcut.' : 'Select the sentence to begin.');
}

function setTutorialHint(text) {
  document.getElementById('tutorial-hint').textContent = text;
}

function nudgeSelect() {
  const sample = document.getElementById('tutorial-sample');
  sample.classList.remove('nudge');
  void sample.offsetWidth;
  sample.classList.add('nudge');
  setTutorialHint('Highlight the sentence first, then press the shortcut.');
}

function eventMatchesShortcut(e, accel) {
  const parts = accel.split('+');
  const needMeta = parts.includes('CommandOrControl') || parts.includes('Command') || parts.includes('Cmd');
  const needAlt = parts.includes('Alt') || parts.includes('Option');
  const needShift = parts.includes('Shift');
  const key = parts.find((p) => !['CommandOrControl', 'Command', 'Cmd', 'Control', 'Ctrl', 'Alt', 'Option', 'Shift'].includes(p));
  if (needMeta !== (e.metaKey || e.ctrlKey)) return false;
  if (needAlt !== e.altKey) return false;
  if (needShift !== e.shiftKey) return false;
  const pressed = e.key === ' ' ? 'Space' : e.key.length === 1 ? e.key.toUpperCase() : e.key;
  return pressed.toLowerCase() === String(key).toLowerCase();
}

async function runTutorialSnap() {
  if (tutorialBusy || tutorialDone) return;
  const sample = document.getElementById('tutorial-sample');
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount || !sample.contains(sel.anchorNode) || !sel.toString().trim()) {
    nudgeSelect();
    return;
  }

  const text = sel.toString();
  const range = sel.getRangeAt(0).cloneRange();
  tutorialBusy = true;
  hideError('tutorial-error');
  document.getElementById('tutorial-step-select').classList.add('done');
  document.getElementById('tutorial-step-shortcut').classList.remove('step-locked');
  document.getElementById('tutorial-step-shortcut').classList.add('done');
  document.getElementById('tutorial-keys').classList.remove('is-waiting');
  document.getElementById('tutorial-step-watch').classList.remove('step-locked');
  document.getElementById('tutorial-watch-title').textContent = 'Rewriting…';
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
    document.getElementById('tutorial-step-shortcut').classList.remove('done');
    document.getElementById('tutorial-step-watch').classList.add('step-locked');
    document.getElementById('tutorial-watch-title').textContent = 'Watch it rewrite';
    const reason = String(e?.message || '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
    showError('tutorial-error', reason ? `Couldn’t rewrite that. ${reason}` : 'Couldn’t rewrite that. Check your API key and try again.');
    setTutorialHint('Select the text and press the shortcut to retry.');
  }
}

function finishTutorialSnap() {
  tutorialBusy = false;
  tutorialDone = true;
  streamTarget = null;
  const sample = document.getElementById('tutorial-sample');
  sample.classList.remove('is-rewriting', 'is-selected');
  sample.classList.add('is-done');
  document.getElementById('tutorial-step-watch').classList.add('done');
  document.getElementById('tutorial-watch-title').textContent = 'It rewrote live';
  document.getElementById('tutorial-done-btn').disabled = false;
  setTutorialHint('That’s a text snap. It works the same in Mail, Slack, anywhere.');
}

async function completeOnboarding() {
  stopPermPoll();
  window.api.setTutorialActive(false);
  config.onboardingStep = 'done';
  config.onboardingComplete = true;
  await save();
  document.querySelector('.sidebar').classList.remove('hidden');
  renderAll();
  showPane('models');
  toast('You’re ready');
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
    const providerCls = { openai: 'openai', anthropic: 'anthropic', google: 'google', 'openai-compatible': 'compatible' }[m.provider] || 'compatible';
    list.appendChild(buildRow({
      active: m.id === config.activeModelId,
      title: m.name,
      titleSwatch: providerCls,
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
      sub: highlightToken(p.system || p.template.replace(/\s+/g, ' ')),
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

function buildRow({ active, title, titleSwatch, sub, onSelect, onEdit, onDelete, confirming }) {
  const row = document.createElement('div');
  row.className = 'row' + (active ? ' active' : '');

  const main = document.createElement('button');
  main.type = 'button';
  main.className = 'row-main';
  const swatch = titleSwatch ? `<span class="swatch ${titleSwatch}"></span>` : '';
  main.innerHTML = `
    <span class="radio" aria-hidden="true"></span>
    <span class="row-info">
      <span class="row-title">${swatch}${esc(title)}</span>
      <span class="row-sub">${sub}</span>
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
    window.api.openAccessibilitySettings();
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

// Escape first, then wrap the literal {text} token so it stands out. Safe: esc() runs first.
function highlightToken(str) {
  return esc(truncate(str, 72)).replace(
    /\{text\}/g,
    '<span class="token-static">{text}</span>',
  );
}

function truncate(str, len) {
  const s = str || '';
  return s.length > len ? s.slice(0, len) + '…' : s;
}

document.addEventListener('DOMContentLoaded', init);
