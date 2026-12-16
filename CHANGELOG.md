# Changelog

All notable changes to this project are documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.1] - 2026-12-16

### Fixed

- Table cells in Markdown now escape backslashes, so a cell can no longer break its table.

## [1.0.0] - 2026-12-16

### Added

- Download a Blackboard Learn course: pages (as Markdown), files, syllabus, web links, instructors with photos and announcements.
- Download recorded classes from Class: screen-share video and transcript, organized by week.
- Automatic split of mixed recordings into lectures and support sessions, based on who spoke the most.
- Interface in Spanish and English, following Chrome's language.
- Light download (skip complementary images) and paced download (avoid rate limits).
- Output format `1`: Markdown files with YAML front matter, identified by a `type` field.
