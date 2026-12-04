# Security policy

## Reporting a vulnerability

Please do **not** report a security problem in a public issue, pull request or
forum post.

Report it privately through GitHub instead: open the **Security** tab of this
repository, then **Report a vulnerability**.

No such button? Private reporting is not enabled yet: open an issue that only
asks the maintainers for a private contact, without any detail of the problem,
and send the report there.

Include, when you can:

- the version of the integration and of Gladys;
- what an attacker can do, and the steps to reproduce it;
- the log lines that help (remove tokens, passwords and addresses first).

The fix ships as a new version of the integration, and the advisory is
published once users can update.

## Supported versions

Only the latest release receives security fixes: update the integration from
Gladys before reporting a problem.

## Scope

In scope: the code of this repository and the Docker image it publishes.

What the integration handles:

- an **AWS access key** (ID and secret access key) of an IAM user, from the
  Gladys configuration: the secret signs the requests (AWS Signature Version 4)
  and is never sent, logged nor written to disk. Give this user only the
  minimal policy of the documentation, limited to one hosted zone;
- under `/data`, `route53-state.json`: the public addresses, and per name the
  addresses in place at Route 53, the last error and a 12-character fragment
  of a SHA-256 of the key (secret included), zone and TTL (to notice a change);
- outgoing HTTPS requests only: `route53.amazonaws.com`, and three public
  address services (ipify, icanhazip, ident.me). No port is opened.

Out of scope: Gladys Assistant itself (see its
[security policy](https://github.com/GladysAssistant/Gladys/security/policy)),
and the third-party services and devices the integration talks to.
