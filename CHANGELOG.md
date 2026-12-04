# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.0.0] - 2026-12-04

### Added

- Amazon Route 53 dynamic DNS: the A records (and AAAA records, as an option)
  of names in a hosted zone follow the public address of the home. The
  address is read every 5 minutes by default (two of three services must
  agree); Route 53 is read first, and only a record that differs is changed
  (UPSERT), with the TTL of your choice.
- One device per name (IPv4 and IPv6 in place, last result, last update) and a
  "Public address" device.
- An "Update now" action, a scene action and a dashboard widget with the
  public address, the state of each name and an Update now button.
- Scene triggers: public address changed, record updated, update failed (with
  the reason: access key refused, permission denied, zone not found…).
- The connection status says what is missing or what AWS refused.
- A minimal IAM policy, limited to the hosted zone, in the documentation.
- Texts and documentation in English, French, German and Spanish.

[Unreleased]: https://github.com/guim31/gladys-route53/compare/v1.0.0...HEAD
[1.0.0]: https://github.com/guim31/gladys-route53/releases/tag/v1.0.0
