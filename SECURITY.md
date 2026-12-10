# Security policy

## Supported versions

Security fixes go into the latest release only. Please update to it before reporting.

BaseCraft can tell you when a newer version is out (File > Options > General > New versions). It is off until you say yes. When on, it asks GitHub's public list of this repository's releases once a day at most, from the main process: no cookie, no identifier, a generic User-Agent, at most 10 seconds and 1 MB, nothing about you or your databases (GitHub sees your IP address, as for any web page). It downloads and installs nothing. The page it opens is built from this repository's address and the version found, never from the answer. A release that fixes data loss or a vulnerability carries `<!-- basecraft:important -->` in its release notes: the notice is then more visible and cannot be skipped for good. An administrator can turn the notice off for everyone with `"updateCheck": false` in the system trust.json (see the README).

## Reporting a vulnerability

Please do not open a public issue for a security problem.

Report it privately through GitHub: [Report a vulnerability](https://github.com/gdsolutions-dev/BaseCraft/security/advisories/new) (Security tab > Report a vulnerability). Include:

- the BaseCraft version (File > About) and your system;
- what an attacker can do, and the steps or a file that shows it.

We will acknowledge your report within a week, keep you informed of the fix, and credit you in the advisory unless you prefer otherwise.
