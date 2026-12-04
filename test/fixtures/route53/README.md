# Route 53 answers

Captured on 2026-12-04 from [motoserver/moto](https://github.com/getmoto/moto), an
AWS emulator, with the integration's own client (`src/route53.js`) signing the
requests. The zone id is replaced by `Z0EXAMPLE1ZONE2ID3456`; the account
`123456789012` is moto's fixed fake account.

| File                           | Request                                | Setup                                |
| ------------------------------ | -------------------------------------- | ------------------------------------ |
| `get-hosted-zone.xml`          | GetHostedZone                          | zone `example.com`                   |
| `list-empty.xml`               | ListResourceRecordSets                 | no record for the name               |
| `list-a-aaaa.xml`              | ListResourceRecordSets                 | A, AAAA and TXT on the name          |
| `change.xml`                   | ChangeResourceRecordSets (UPSERT)      |                                      |
| `no-such-hosted-zone.xml`      | GetHostedZone                          | unknown zone id                      |
| `invalid-change-batch.xml`     | ChangeResourceRecordSets               | a name outside the zone              |
| `access-denied.xml`            | ChangeResourceRecordSets, IAM enforced | a user without any permission        |
| `signature-does-not-match.xml` | ChangeResourceRecordSets, IAM enforced | a wrong secret access key            |
| `invalid-client-token-id.xml`  | ChangeResourceRecordSets, IAM enforced | an access key id that does not exist |
