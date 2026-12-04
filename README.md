# Route 53 Dynamic DNS for Gladys Assistant

A [Gladys Assistant](https://gladysassistant.com) integration that keeps A
records (and AAAA records, as an option) of an
[Amazon Route 53](https://aws.amazon.com/route53/) hosted zone pointed at the
public address of your home: dynamic DNS on your own domain. Route 53 only:
other dynamic DNS providers have their own integrations.

> **Developed without the hardware: feedback welcome.** Tested against
> [moto](https://github.com/getmoto/moto), an AWS emulator, but not against a
> real AWS account nor a real Gladys installation. Please report what works and
> what does not in the [issues](https://github.com/guim31/gladys-route53/issues).

## Features

- Up to 8 names of one hosted zone (`example.com`, `home.example.com`,
  `*.example.com`…) follow the public IPv4 and/or IPv6 address of the home,
  with the TTL of your choice (300 s by default).
- The public address is read every 5 minutes by default (1 minute to 1 hour)
  from three services in turn; a new address needs two of them to agree.
- Route 53 is only called when a record must change, after a new name, key,
  zone or TTL, once a day to check, or on demand. The record sets are read
  first and only what differs is sent, as one UPSERT change batch per name. An
  alias or routing policy record is never overwritten.
- What Route 53 holds is kept under `/data`: a restart sends nothing. Failures
  are retried after 2, 4, 8… minutes (one hour at most); a refused key, a
  missing permission or an unknown zone waits for a change.
- Devices: one per name (IPv4 and IPv6 in place, last result, last update) and
  a "Public address" device.
- An **Update now** action, a scene action and a dashboard widget.
- Scene triggers: public address changed, record updated, update failed (with
  its reason).
- A connection status that says what is missing or what AWS refused.
- English, French, German and Spanish.

## Requirements

- Gladys Assistant 5.1.0 or later, with Internet access.
- A public hosted zone in Amazon Route 53, and an IAM user with an access key
  and the minimal policy of the documentation (read the zone and its records,
  UPSERT A and AAAA records only).

## Installation

In Gladys, open **Integrations → Install from GitHub** and enter
`https://github.com/guim31/gladys-route53`. Then fill in the access key, the
hosted zone ID and the names in the configuration. Step-by-step instructions
and the IAM policy: [docs/en.md](docs/en.md) (also in [French](docs/fr.md),
[German](docs/de.md) and [Spanish](docs/es.md)).

## How it works

Three calls of the Route 53 API (`https://route53.amazonaws.com/2013-04-01/`),
signed with AWS Signature Version 4 by the integration itself (`node:crypto`,
no AWS SDK: the sandbox has 256 MB):

- `GetHostedZone`, once per key and zone, to check that each name belongs to
  the zone;
- `ListResourceRecordSets` for a name, to compare its A and AAAA records with
  the public address and the TTL;
- `ChangeResourceRecordSets` with `UPSERT` changes, only for what differs.

The public address comes from ipify, icanhazip and ident.me, asked one after
the other (same logic as
[gladys-namecheap-dns](https://github.com/guim31/gladys-namecheap-dns) and
[gladys-freedns](https://github.com/guim31/gladys-freedns)).

## Checked for real, and what was not

- The signature against the official AWS test vectors (`get-vanilla`,
  `get-vanilla-query-order-key-case`).
- The client against `motoserver/moto` in Docker: zone read, records created,
  updated and read back (A and AAAA), unknown zone, name outside the zone; and,
  with IAM enforced in moto, a key without permission (`AccessDenied`), a wrong
  secret (`SignatureDoesNotMatch`) and an unknown key (`InvalidClientTokenId`).
  The answers are in `test/fixtures/route53`.
- The Docker image, run with the constraints of the Gladys sandbox (read-only
  rootfs, all capabilities dropped, 256 MB), against moto and the fake Gladys
  of the SDK.
- Not checked: a real AWS account, and a real Gladys installation.

## Limitations

- One hosted zone per installation, 8 names at most.
- IPv6 needs IPv6 in the Docker network of Gladys, which is rare.
- Behind a CGNAT, the public address is shared and dynamic DNS cannot reach the
  home.

## Development

```bash
npm ci
npm run format:check
npm run lint
npm test
npx -y github:GladysAssistant/integration-store --skip-image-check .
```

The tests never touch the network: they run against the fake Gladys of the SDK
and a fake Route 53 that checks the signatures (`test/helpers/fakeRoute53.js`).
`ROUTE53_ENDPOINT` points the integration at an emulator such as moto, for
manual tests only.

## Credits

- Built from the official
  [integration template](https://github.com/GladysAssistant/integration-template-js)
  and [SDK](https://github.com/GladysAssistant/integration-sdk-js) of Gladys
  Assistant.
- The behaviour follows the dynamic DNS integrations of the Gladys community
  (guim31/gladys-namecheap-dns, guim31/gladys-freedns,
  William-De71/gladys-ovhcloud-dynhost, LM1LC3N7/gladys-public-ip) and the
  `route53` integration of [Home Assistant](https://github.com/home-assistant/core)
  (Apache-2.0).
- Test answers captured from [moto](https://github.com/getmoto/moto)
  (Apache-2.0).
- Cover: the Amazon Route 53 architecture icon from the official
  [AWS Architecture Icons](https://aws.amazon.com/architecture/icons/), a
  trademark of Amazon.com, Inc. or its affiliates, used only to name the
  service.

## Disclaimer

Not affiliated with, endorsed by or sponsored by Amazon Web Services or
Amazon.com, Inc. Amazon Route 53 and AWS are trademarks of Amazon.com, Inc. or
its affiliates.

## License

[Apache-2.0](LICENSE)
