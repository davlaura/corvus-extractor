<div align="center">

# Corvus Extractor

**Download your Blackboard courses and keep them with you, offline.**

![Version](https://img.shields.io/badge/version-1.0.1-6a5cff)
![Google Chrome](https://img.shields.io/badge/Google%20Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)
![License](https://img.shields.io/badge/license-Apache%202.0-blue)

[Español](README.md) · **English**

<img src="docs/images/demo-course-en.gif" alt="Downloading a course with Corvus Extractor" width="880">

</div>

<br>

## <img src="docs/images/icons/what.svg" width="22" align="top"> What it does

Corvus Extractor is a Google Chrome extension that saves your Blackboard course content to your computer, organized by week, so you can use it offline:

- Course pages and text, converted to Markdown
- Files, syllabus and links
- Announcements
- Instructors, with their photo
- Recorded classes, with video and transcript

For now it works with **Blackboard Learn** and with recorded classes in **Class**.

<br>

## <img src="docs/images/icons/install.svg" width="22" align="top"> Installation

1. Download this repository [by clicking here](https://github.com/davlaura/corvus-extractor/archive/refs/heads/main.zip) or with the green **Code → Download ZIP** button and unzip it.
2. In Google Chrome, go to `chrome://extensions`.
3. Turn on **Developer mode** (top right).
4. Click **Load unpacked**, open your **`extension`** folder (the one you just downloaded) until you can see the `manifest.json` file (do not select it) and click the **Select** button at the bottom right.

<p align="center"><img src="docs/images/demo-install-en.gif" alt="Installing Corvus Extractor in Chrome" width="760"></p>

> **Tip:** pin the extension to Chrome's toolbar from the extensions icon (the puzzle piece) to keep it handy.

<br>

## <img src="docs/images/icons/usage.svg" width="22" align="top"> Usage

### 1. Course content

Open your course in Blackboard, click the extension icon, then click **Download**.

<p align="center"><img src="docs/images/demo-course-en.gif" alt="Downloading a course's content" width="760"></p>

### 2. Recorded classes

Open the course's recorded classes, go to the recordings tab, click the extension icon, then click **Download**. Lectures and support sessions are separated automatically.

<p align="center"><img src="docs/images/demo-recordings-en.gif" alt="Downloading recorded classes" width="760"></p>

> When it finishes, **Show in folder** takes you straight to your course.

<br>

## <img src="docs/images/icons/result.svg" width="22" align="top"> What you get

Your course is saved in the **Downloads** folder, organized by weeks, units, announcements and instructors.

<p align="center"><img src="docs/images/demo-folder-en.gif" alt="Course folder in Downloads" width="760"></p>

<br>

## <img src="docs/images/icons/corvus.svg" width="22" align="top"> Corvus — coming soon

Corvus Extractor is the first part of **Corvus**, a platform to organize, explore and study the courses you saved, visually: weeks, classes, materials and announcements in one place, with no internet needed.

It will be released in the coming weeks. Corvus Extractor works on its own and is also fully compatible with Corvus.

<p align="center"><img src="docs/images/corvus-preview-en.png" alt="Corvus preview" width="760"></p>

<br>

## <img src="docs/images/icons/privacy.svg" width="22" align="top"> Privacy

- Everything is saved only on your computer.
- The extension sends no data to any server.
- It uses your open browser session: it never asks for or stores passwords.

<br>

## <img src="docs/images/icons/docs.svg" width="22" align="top"> Documentation

- [Output format](docs/en/FORMAT.md): which folders and files it creates.
- [Architecture](docs/en/ARCHITECTURE.md): how the extension is built.
- [Changelog](CHANGELOG.md) · [Security](SECURITY.md)

<br>

## <img src="docs/images/icons/license.svg" width="22" align="top"> License

- Distributed under the [Apache 2.0](LICENSE) license.

> <sub>Blackboard and Class are trademarks of their respective owners. Corvus Extractor is an independent project and is not affiliated with them.</sub>
