# Text Improver

A lightweight macOS menu bar app that lets you highlight any text and improve it using LLMs, powered by the [Vercel AI SDK](https://sdk.vercel.ai).

## Features

- **System-wide text improvement** — select text anywhere, press `⌘⇧I`, and get an improved version
- **Multiple LLM providers** — OpenAI, Anthropic, Google, or any OpenAI-compatible API (Groq, Together, Ollama, etc.)
- **Configurable prompts** — ships with 6 defaults (Improve, Fix Grammar, Make Concise, Make Friendly, Make Professional, Simplify); add your own
- **Streaming responses** — see results as they arrive
- **Replace or iterate** — replace the original text, copy the result, or iterate to keep refining
- **Configurable keyboard shortcuts**
- **Dark mode support**

## Setup

```bash
npm install
npm start
```

## First Run

1. The app starts as a menu bar icon (pencil). Right-click it to access Settings.
2. **Grant Accessibility permissions**: the app uses `System Events` to capture selected text. Go to **System Settings → Privacy & Security → Accessibility** and add the Electron/Terminal app.
3. **Add a model**: Open Settings → Models → Add Model. Enter your API key and model ID.
4. Select text anywhere, press **⌘⇧I** (default shortcut), and click **Improve**.

## Configuration

### Models

Each model needs:
- **Display Name** — what you see in the dropdown
- **Provider** — `OpenAI`, `Anthropic`, `Google`, or `OpenAI-Compatible`
- **API Key** — your provider API key
- **Base URL** — (optional) for custom endpoints like Ollama (`http://localhost:11434/v1`)
- **Model ID** — e.g. `gpt-4o`, `claude-sonnet-4-20250514`, `gemini-pro`

### Prompts

Each prompt has:
- **Name** — display name
- **System Prompt** — sets the AI's behavior
- **User Template** — must include `{text}` placeholder for the selected text

### Shortcuts

- Default trigger: `⌘⇧I` (`CommandOrControl+Shift+I`)
- Open Settings → General to record a new shortcut
- Inside the popup: `⌘↵` to improve, `Esc` to close

## Tech Stack

- **Electron** — lightweight menu bar app (no dock icon)
- **Vercel AI SDK** — `ai`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `@ai-sdk/google`
- **Vanilla JS** — no frontend framework, no build step
