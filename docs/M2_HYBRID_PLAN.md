# Plan: local SAM with real S3, DynamoDB and SSM ("Mode B"). Audit and plan only, awaiting review

Status, 20 Dec 2026: **nothing here is implemented, and no AWS API call was made to write it.** The only things tested were local: SAM CLI and Docker, with credentials removed. Each item below is marked **[verified locally]**, **[read in code]** or **[to verify]**.

## 1. Current architecture findings

- **Branch:** `m2-infra`, head `927b084` (M7 record). M1–M4 are merged into `main`. M5, M2-local, M6 and M7 are local only, on this branch. Uncommitted: `package.json` (`test:e2e` alias) and draft submission docs in `docs/submission/`.
- **Modes in code [read in code]:** `ADAPTERS` is `memory` (default) or `aws`. `services/api/src/config.ts` refuses:
  - `aws` outside Lambda without `KSH_ALLOW_LIVE_AWS=1`;
  - `aws` when `AWS_SAM_LOCAL` is set;
  - `memory` inside Lambda.

  `adapters/aws/clients.ts` is the only place that builds SDK clients and repeats the check. Clients use the SDK's default endpoints, region and credential chain.
- **AWS path [read in code]:** `adapters/aws/wiring.ts` `createAwsRuntime` wires DynamoDB repositories (orders, verifications, upload tickets in the verifications table, ops), the S3 blob store, the presigned-POST signer and the saved-copy link signer, `LambdaQueue` (`InvokeCommand`, `InvocationType: 'Event'`), and SSM flags plus the IP-hash secret. Both Lambda handlers (`handlers/public.ts`, `handlers/process.ts`) go through it.
- **SDK operations used:**
  - DynamoDB: GetItem, PutItem, UpdateItem, DeleteItem, Query (orders `gsi1`), TransactWriteItems (order publish only).
  - S3: PutObject, GetObject, ListObjectsV2, DeleteObjects, HeadObject (publish), presigned POST, presigned GET.
  - Lambda: Invoke (Event).
  - SSM: GetParameter (flags; IP-hash SecureString with decryption).
- **Template [read in code]:** the HTTP API with 17 routes, three functions plus the OCR layer, the three tables, the data and corpus buckets, and the flags parameter. Per-function IAM policies are already least-privilege and are the basis for section 5. Bucket and table names are `ksh-<stage>-…`, and the flags parameter is `/ksh/<stage>/flags`, with stage `dev` or `prod`.
- **Repository docs vs code:**
  - The docs say Region `ap-south-1`. The code has no Region literal; the Region comes from the environment.
  - `env.local.example.json` deliberately leaves `ADAPTERS=aws` from the template, so every SAM invoke stops at the guard. `scripts/m2/local-invoke.sh` removes credentials and points the AWS config files at nothing.
- **SAM CLI env-var behaviour [read in code / SAM docs]:** `--env-vars` overrides only variables that the template already declares for the function. Any new variable must be declared in `template.yaml` (empty, so it is inert when deployed).

## 2. Recommended architecture (Mode B)

```
Browser ──▶ Vite 127.0.0.1:5173 ──/v1 proxy──▶ sam local start-api 127.0.0.1:3000 ──▶ PublicApiFunction (container)
   │                                                                                      │  HTTPS: S3, DynamoDB, SSM, STS in ap-south-1
   │ presigned POST (HTTPS, CORS)                                                         │  http://host.docker.internal:3001 (Invoke, Event)
   ▼                                                                                      ▼
 real S3 data bucket (ap-south-1)                                  sam local start-lambda 127.0.0.1:3001 ──▶ ProcessFunction (container, Tesseract.js layer)
                                                                                                             │ HTTPS: S3, DynamoDB, SSM, STS
```

- **Mode A (memory):** unchanged. Used by unit tests, the dev server and e2e.
- **Mode B (`ADAPTERS=sam-aws-data`):**
  - Lambda code runs only in SAM Local.
  - S3, DynamoDB, SSM and STS use the real regional endpoints in `ap-south-1`.
  - The Lambda client uses only the local SAM endpoint.
  - No Lambda, API Gateway or CloudFront resource exists in AWS.
- **Mode C (`ADAPTERS=aws`):** unchanged and inactive. The `AWS_SAM_LOCAL` refusal for `aws` stays as it is.

LocalStack is **not needed**: the SAM approach covers everything this mode requires. (An image was pulled earlier under the superseded direction; remove it with `docker rmi localstack/localstack:latest`. It was never started.)

## 3. Required code and configuration changes (after approval)

1. **`config.ts`:** add a separate `ADAPTERS` value, `sam-aws-data`, with fail-closed rules. The existing rules stay unchanged.
   - Refused in a deployed Lambda (`AWS_EXECUTION_ENV` set without `AWS_SAM_LOCAL`).
   - Outside SAM (host scripts) it needs `KSH_ALLOW_AWS_DATA=1`. It can never be combined with `KSH_ALLOW_LIVE_AWS=1`.
   - Required: `KSH_LOCAL_LAMBDA_ENDPOINT` (http on `127.0.0.1`, `localhost` or `host.docker.internal` only), `KSH_EXPECTED_ACCOUNT_ID` (12 digits), `KSH_EXPECTED_REGION`, and `AWS_REGION`, which must equal `KSH_EXPECTED_REGION`.
   - Required: `KSH_EXPECTED_ROLE_NAME` (the dedicated role, section 5).
   - No default anywhere, so a missing value never selects another mode.
2. **`clients.ts`:** Mode B factories.
   - Credentials come from the environment variables only (`fromEnv`, which SAM fills from the named profile). There is no profile, SSO or instance-metadata fallback, and the factory refuses if the variables are absent.
   - A request-host pin runs on every client:
     - S3: `s3.<region>.amazonaws.com` or `<bucket>.s3.<region>.amazonaws.com`;
     - DynamoDB: `dynamodb.<region>.amazonaws.com`;
     - SSM: `ssm.<region>.amazonaws.com`;
     - STS: `sts.<region>.amazonaws.com`;
     - Lambda: the local endpoint only.

     A request to any other host, including `lambda.*.amazonaws.com`, throws before it is sent.
3. **`wiring.ts`, at cold start in Mode B:**
   - (a) `sts:GetCallerIdentity`: the account must equal `KSH_EXPECTED_ACCOUNT_ID`, and the ARN must be `assumed-role/<KSH_EXPECTED_ROLE_NAME>/…`. Anything else is refused, including the account-wide full-access role.
   - (b) A connect probe to `KSH_LOCAL_LAMBDA_ENDPOINT`. If it is unreachable, start-up fails, so no request is accepted that could not be processed.
4. **Small configuration additions:**
   - `FLAGS_PARAM` (optional; default stays `/ksh/<stage>/flags`), so local resources never take a name a future `dev` stack would create.
   - `BUCKET_CORPUS` may equal `BUCKET_DATA`: one bucket, with the `orders/` prefix for saved copies.
5. **`template.yaml`:** declare `KSH_LOCAL_LAMBDA_ENDPOINT`, `KSH_EXPECTED_ACCOUNT_ID`, `KSH_EXPECTED_REGION`, `KSH_EXPECTED_ROLE_NAME` and `FLAGS_PARAM` as `''` in Globals. They are inert when deployed, because Mode B is refused there. A test asserts they stay empty.
6. **Environment files:**
   - `env.sam-aws-data.example.json` is tracked and has placeholders only.
   - The real `env.sam-aws-data.json` is git-ignored, because it holds the account ID and resource names.
   - No credentials go in any file.
7. **`scripts/sam-aws-data/`:** `preflight.sh`, `start.sh` and `stop.sh`.
   - Preflight checks:
     - the named profile resolves to the expected account and role;
     - the Region is `ap-south-1`;
     - Docker is running;
     - `AWS_EC2_METADATA_DISABLED=true`;
     - no `AWS_ACCESS_KEY_ID` in the shell.
   - Start:
     - `sam build`;
     - `sam local start-lambda --profile ksh-localdev --region ap-south-1 --env-vars … --warm-containers LAZY --skip-pull-image`;
     - `sam local start-api` with the same options;
     - Vite with `KSH_API_TARGET=http://127.0.0.1:3000`.
8. **`corpus:publish`:** add `--include-demo` (stage `dev` only) to publish the two synthetic demo orders. It stays owner-run.
9. **Web preview CSP:** `connect-src` takes the bucket origin from the environment. The dev server is unchanged.
10. **Copy:** the Privacy page's "local version" paragraph must say that in this mode uploads are stored in the project's S3 bucket in Mumbai for at most one day.

## 4. Networking and endpoints

| Caller | Runs in | Target | Endpoint |
|---|---|---|---|
| Browser | Windows host | Vite | `http://127.0.0.1:5173` |
| Vite proxy | host | API emulator | `http://127.0.0.1:3000` (`KSH_API_TARGET`) |
| Public API code | SAM Linux container | S3, DynamoDB, SSM, STS | SDK default regional HTTPS endpoints, `ap-south-1`, host-pinned |
| Public API code | container | process function | `http://host.docker.internal:3001`. **[verified locally]** From a container, `host.docker.internal` resolved to `192.168.65.254` and reached SAM's `127.0.0.1:3001` (HTTP 202), so SAM need not bind to all interfaces. `localhost` inside a container is the container itself |
| Process code (requeue) | container | itself | `http://host.docker.internal:3001` |
| Host scripts and tests | host | process function | `http://127.0.0.1:3001` |
| Browser | host | S3 upload | presigned POST to `https://<bucket>.s3.ap-south-1.amazonaws.com`. The bucket's CORS allows `http://127.0.0.1:5173`, `http://localhost:5173` and `http://127.0.0.1:4173`, POST only |

Docker Desktop is already set to IPv4 only (toolchain record). Containers reach AWS through Docker Desktop's NAT.

## 5. IAM and credentials

- **Identity:** one dedicated role, `ksh-localdev-app`, created by the owner later.
  - Trust: the owner's login role in this account. Add `MaxSessionDuration` 3600.
  - Named profile in the owner's `~/.aws/config`, never in the repository:
    ```
    [profile ksh-localdev]
    role_arn = arn:aws:iam::<ACCOUNT_ID>:role/ksh-localdev-app
    source_profile = default
    region = ap-south-1
    ```
  - SAM resolves the profile and passes temporary credentials into each container. **[read in code]**: `samcli/local/lambdafn/env_vars.py` sets `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` and `AWS_SESSION_TOKEN` from the resolved profile. Installed botocore 1.44.23 includes the `aws login` session provider. **[to verify]**: assuming the role from an `aws login` source profile, end to end.
  - Sessions last at most 1 h. Restart `start.sh` after that.
- **Policy** (identity-based, resource-scoped; mirrors the template's function policies):
  - DynamoDB:
    - orders table and `index/gsi1`: `GetItem`, `Query`;
    - verifications table: `GetItem`, `PutItem`, `UpdateItem`, `DeleteItem`;
    - ops table: `GetItem`, `UpdateItem`.
  - S3 data bucket:
    - `uploads/*`: `PutObject` (needed so the browser's presigned POST succeeds), `GetObject`, `DeleteObject`;
    - `ocr/*`: `GetObject`, `PutObject`, `DeleteObject`;
    - `ready/*`, `orders/*`: `GetObject`;
    - bucket: `ListBucket`, with an `s3:prefix` condition on `uploads/` and `ocr/`.
  - SSM: `GetParameter` on `/ksh/localdev/flags` and `/ksh/localdev/ip-hash-secret`. The SecureString uses the AWS-managed `aws/ssm` key, as the deployed template assumes (no KMS statement). **[to verify]** live.
  - STS: `GetCallerIdentity` needs no permission.
  - **No** `lambda:*`, no wildcards on resources, no IAM actions.
- **Corpus publishing** (writes orders and ops): a second, optional policy, `ksh-localdev-publisher` (`PutItem`/`UpdateItem`/`ConditionCheckItem` on orders and ops, `PutObject`/`GetObject` on `orders/*`). Alternatively the owner runs the one-off publish with their own session. The application role never gets these.
- The new AWS experience applies managed SCPs and RCPs. **[to verify]**: creating a role and assuming it is allowed in this project (see the SCP/RCP documentation linked in CLAUDE.md).

## 6. AWS resource provisioning plan (owner-run, later; nothing created now)

A separate minimal template, `infra/local-data/template.yaml` (CloudFormation, not SAM; no functions). The owner deploys it as its own stack `ksh-localdev-data` in `ap-south-1` and removes it with one `delete-stack`.

| Resource | Settings |
|---|---|
| S3 `ksh-localdev-data-<ACCOUNT_ID>-ap-south-1` | Block public access, SSE-S3, BucketOwnerEnforced. Lifecycle: `uploads/` 1 day, `ocr/` 7 days, abort multipart after 1 day. CORS as in section 4. Deny non-TLS. `DeletionPolicy: Delete` |
| DynamoDB `ksh-localdev-orders` | pk/sk, plus `gsi1` (gsi1pk/gsi1sk, ALL). On-demand. **No** PITR, no deletion protection |
| DynamoDB `ksh-localdev-verifications` | pk/sk, TTL `expiresAt`, on-demand |
| DynamoDB `ksh-localdev-ops` | pk/sk, TTL `expiresAt`, on-demand |
| SSM `/ksh/localdev/flags` | String, the same JSON as the template |
| IAM role `ksh-localdev-app` (+ optional publisher policy) | Section 5. Needs `CAPABILITY_NAMED_IAM` |
| SSM `/ksh/localdev/ip-hash-secret` | **SecureString**, which CloudFormation cannot create. The owner runs `aws ssm put-parameter --type SecureString` with a random value generated locally and not printed |

After provisioning, the owner runs `corpus:publish --apply --include-demo` against these names. **Not created:** Lambda, layers, API Gateway, CloudFront, alarms, SNS, log groups, budgets.

## 7. Cost

Use is a few hundred requests and a few MB.

- **S3:** storage for at most one day, request charges in fractions of a cent, and downloads to the laptop (data transfer out, inside the monthly free allowance).
- **DynamoDB on-demand:** per request, cents at most. Storage is KB.
- **SSM:** standard parameters are free. Decrypting through the AWS-managed key is within KMS's free request allowance.
- **STS:** free.

No hourly or recurring charge, apart from storage that rounds to zero. The FREE plan's credits apply. Not estimated reliably: exact per-request prices (check the ap-south-1 pricing pages), and whether every action is allowed on the FREE plan. All four services are on the supported list.

## 8. Asynchronous invoke compatibility

Results:

- **[read in code]** SAM CLI 1.175.0, `local_lambda_http_service.py`: a non-durable `Event` invoke is submitted to a thread pool and answered with **202** at once.
- **[verified locally, no credentials]** With `sam local start-lambda`:
  - the SDK `InvokeCommand` with `InvocationType: 'Event'` from the host returned `StatusCode 202` in 32 ms;
  - the raw call from a container through `host.docker.internal:3001` returned `202 ACCEPTED`;
  - SAM then ran both invocations in their own ProcessFunction containers (START/END/REPORT logged).
- The existing `LambdaQueue` and processing semantics therefore work unchanged. Nothing needs replacing.
- Caveat: SAM does no retries or dead-letter handling for async invokes. The app's existing stuck-item detection (BACKEND 9) covers this, as in AWS.

## 9. Step-by-step implementation (after approval)

1. Code for sections 3.1–3.4 with unit tests: refusal matrix, host pins, STS identity check, endpoint probe. All mocked (**Mode A evidence only**).
2. Template variables, env example, scripts; `sam validate --lint`; local SAM runtime tests. These check refusals and a missing endpoint with no credentials (**local SAM runtime evidence**).
3. The provisioning template plus cfn-lint and tests (no deploy).
4. Stop for the owner: exact provisioning commands with cost and teardown. The owner runs them.
5. The owner runs the preflight and the integration script, and shares the output. The script checks:
   1. SSM read;
   2. ticket put and get in DynamoDB;
   3. S3 put, get and delete;
   4. local async invoke;
   5. OCR in the process container;
   6. the result stored and read back;
   7. saved orders;
   8. the full browser workflow.

   It also reads the resources back (the ticket item, the upload object and its expiry rule, the verification item) to confirm the data landed (**real S3/DynamoDB/SSM integration evidence**).
6. Docs: start procedure, demo, acceptance report.

## 10. Risks, limits, acceptance

- **Risks:**
  - Assuming the role from an `aws login` session (to verify).
  - The managed SCPs could block role creation.
  - Credentials expire after 1 h in warm containers.
  - The first OCR cold start in a container takes several seconds.
  - SAM `start-api` is slower than API Gateway.
  - Real parent uploads would sit in S3 for up to a day. The demo should use samples.
- **Limits:**
  - This is **not** a deployment. Deployed Lambda, API Gateway, CloudFront, alarms and budgets stay unverified. AWS-01..AWS-12 stay DEFERRED.
- **Acceptance:**
  - Mode B refuses every misconfiguration in the unit matrix.
  - With the owner's resources, the integration script passes all eight checks, and the read-back shows the expected items and objects.
  - The browser workflow completes through SAM Local.
  - Every report keeps four kinds of evidence separate: mocked, local SAM runtime, real S3/DynamoDB/SSM, and deployed Lambda (none).
