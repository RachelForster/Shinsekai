# Shinsekai Beginner GUI Guide

This guide covers setup and play through the graphical interface alone, without code or terminal commands. It uses the Chinese interface as its reference; when you switch the language to English, the button names change but their locations stay the same.

---

## 1. The two windows you will use

| Window | Similar to | Purpose |
|--------|------------|---------|
| **Settings** | A phone's system settings | Configure AI accounts, manage characters and sprites, generate chat templates, and install plugins. Its title usually contains **Settings**. |
| **Chat** | A game's dialogue screen | Chat with characters, see their sprites change, and hear voice output when enabled. Use this window for the performance itself rather than complex configuration. |

**Typical order:** prepare the API and characters in **Settings** → open **Chat Templates** and click **Start Chat** → play in the **Chat** window.

---

## 2. Open Settings

- **Portable bundle or installer:** extract the archive if needed and double-click **`shinsekai.exe`**.
- **From a source checkout:** run the launcher for your platform in the project folder: **`scripts\start.bat`**, **`scripts/start.command`**, or **`scripts/start.sh`**. If you are not comfortable with that, the portable bundle is usually easier because it only requires double-clicking `shinsekai.exe`.

After startup, you should see a vertical row of buttons on the left and the settings pages on the right.

---

## 3. What the left-hand menu contains

Click a button to change pages; no keyboard shortcuts are required.

| Menu item | What you can do there |
|-----------|-----------------------|
| **API Settings** | Configure the language model (the “brain”), text-to-speech, microphone recognition, and image generation. **Most beginners should start here.** |
| **Characters** | Import or create characters, edit names and backgrounds, upload sprites, assign an emotion keyword to each image, and attach dialogue audio. |
| **Backgrounds** | Import and organize background image sets (sometimes shared as `.bg` files). |
| **Chat Templates** | Select the characters for this conversation and choose performance options. Shinsekai generates the instructions used by the AI, which you can save and then use to **Start Chat**. |
| **Plugins** | Enable, disable, and remove plugins; discover extensions online; and configure advanced **MCP** connections to external tools. Beginners can leave this for later. |
| **Tools** | Additional utilities, depending on your installed version. |

Many sections are collapsible. Click the triangle (▶) beside a section to expand or collapse it and reduce the amount of text on screen.

---

## 4. API Settings

### 4.1 Three things to understand

1. **Large language model (LLM):** the online or local AI that writes the character replies. It usually needs an **API key**.
2. **Text-to-speech (TTS):** whether dialogue lines are read aloud. You can enable it later.
3. **Automatic speech recognition (ASR):** converts microphone input into text. The usual default is **Vosk**; other backends may require plugins.

Image generation and ComfyUI are advanced features. Leave them blank or at their defaults until you need them.

### 4.2 Configure the language model (required for chat)

1. Open **API Settings** from the left-hand menu.
2. Choose a provider from the model-provider selector.
3. Enter the **model ID** from that provider's documentation.
4. Enter your **API key**. Keep it private.
5. Enter the **API base URL** if it is not filled in automatically.
6. Scroll to the bottom of the page and click **Save** (hover over the button to see which configuration file it writes).

The values take effect only after they are saved. If you close the window without saving, your changes are lost.

### 4.3 Voice output (TTS) and microphone input (ASR)

- **TTS:** in **API Settings**, choose a voice engine, such as no voice, GPT-SoVITS, or Genie TTS. Engines that require a local service may ask for a downloaded bundle, path, or service URL.
- **ASR:** choose the microphone-recognition backend in the same area. The default is a reasonable starting point. If selecting a backend reveals additional fields, follow the corresponding plugin or engine guide.

### 4.4 Image generation (optional)

You can leave the ComfyUI URL and workflow empty if you do not want the AI to generate images during chat. Configure them later using the in-app resources or a video tutorial.

For **AI sprite generation** in Characters, read the [sprite generation and MiniMax H3 guide](CHARACTER_SPRITE_GENERATION_zh-CN.md) (Chinese). For a first H3 setup, generate a short test video in ComfyUI before connecting it to Shinsekai; other configured image-generation services can also be used.

---

## 5. Characters and sprites

1. Open **Characters** from the left-hand menu.
2. **Import a character pack made by someone else:**
   - Click **Choose File** or **Import from File** and select one or more **`.char`** files.
   - Click **Import Characters from File** (or the equivalent button) and wait for completion.
3. **Edit the name or story:** change fields such as **Character Name** and **Character Settings**. AI-assisted writing is available after configuring a model in **API Settings**.
4. **Sprites:** click **Choose Sprite Image** or **Upload Image**, adjust the display scale, and enter keywords for each expression so dialogue can switch images automatically.
5. In the character-profile/save area, click **Add or Save Character Settings** so your changes are not lost when you close the window.

---

## 6. Backgrounds

Use this page to manage sets of scene backgrounds, including **`.bg`** packages.

- To import a set, click **Choose Files…** and then **Import Background Group from Files**.
- After editing its name or preview, use the page's **Save** action.

---

## 7. Chat templates: generate, save, and start

1. Open **Chat Templates**.
2. In **Generate Template (select characters and options)**, select at least one character for this conversation.
3. Adjust the generated system template and rules as needed. Beginners can keep the defaults and experiment later. The **Scenario** field can describe the direction of the story.
4. Click **Generate** if the page does not generate automatically. Wait for the **Generated System Template** box to contain text. This is the performance instruction set for the AI; you do not need to memorize it.
5. In **Save Template**, enter a file name and click **Save Template** so you can reuse it.
6. Click **Start Chat** to open the **Chat** window. If Shinsekai says no template was found, generate and save one first.

**Tip:** if the main window offers **Load Last Chat and Start**, you can use a recent save to continue quickly. The exact action depends on your version.

---

## 8. Plugins

- **Manage plugins:** use the cards to enable or disable extensions. After changing a manifest, fully close and reopen Settings so everything is loaded.
- **Discover plugins:** download extensions from the online list when connected to the internet. Restart the application after installation.
- **MCP:** this connects external tools for advanced users. If it asks for additional software or fails, skip it for now or read the MCP section in the [Chinese README](README_zh-CN.md).

---

## 9. During chat

- Type in the input box to send a message; the character replies according to the template.
- If the template presents choices, click a branch.
- If TTS is enabled and configured correctly, dialogue may be spoken aloud. If there is no sound, return to **API Settings** and check whether TTS is disabled or whether the path or local service is not running.
- Use the available history, clear-screen, and skip-playback controls as labeled in your version.

---

## 10. Troubleshooting

| Symptom | What to check |
|---------|---------------|
| **Start Chat says no template exists** | Generate and save a template once in **Chat Templates**. |
| **The character has no voice** | Check whether the TTS engine is disabled. For GPT-SoVITS, Genie, or similar engines, verify the path/URL and that the companion service is running. |
| **An installed plugin has no effect** | Confirm that it is enabled in **Plugin Manager**, then fully exit and reopen Settings. |
| **API changes do not take effect** | Click **Save** at the bottom of **API Settings**. |
| **Not sure where to begin** | Follow **API Settings** (model and key) → **Characters** (import `.char`) → **Chat Templates** (select characters, generate and save, then **Start Chat**). |

---

## 11. Learn more

- Project overview and downloads: [English README](../README.md) or [Chinese README](README_zh-CN.md)
- Chat-theme creation: [Chinese chat UI theme guide](CHAT_UI_THEME_GUIDE_zh-CN.md)
- Plugin development for programmers: [Plugin Developer Guide](PLUGIN_DEVELOPER_GUIDE.md)

If the interface differs slightly from this guide, follow the labels in your installed version.
