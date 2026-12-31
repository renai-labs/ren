# infra/aws

Terraform for one Ren deployment on AWS. The deploy workflow (`.github/workflows/deploy.yml`) releases code into it.

The `cli-release.yml` workflow publishes CLI binaries and the installer under `/ren/` in the app bucket. CloudFront serves those paths directly; app deploys only replace `/app/`.

The site and the app share the domain's root. The bucket holds the site's files at its root and the app's under `/app/`; the CloudFront function in `app-function.js` picks one for each page, and `packages/site/test/app-function.test.ts` tests it. Site sections (`/docs`, `/pricing` and the rest of the list in `app-function.js`) and `/home` get the site. `/` gets the app when the browser has the `ren_signed_in` cookie, which the app sets while someone is signed in, and the landing page otherwise. Any other page gets the app. An old link under `/app` redirects to the same page without `/app`. Set the server's `APP_URL` to the domain's root, with no `/app`.

A new top-level page of the site, such as `/use-cases`, needs its path in that list and a `terraform apply`, or it gets the app. `@ren/site#check:routes`, part of `bun run lint` and `bun run check`, fails when a page is missing from the list. Pages inside a listed section need no change.

```
browser ──HTTPS──▶ CloudFront ──▶ S3 (site files, /; app files, /app/)
browser ──HTTPS <posthog_proxy.name>.<domain>──▶ PostHog's managed reverse proxy ──▶ PostHog
browser ──HTTPS api.<domain>──▶ load balancer ──▶ ECS service server :4100
browser ──HTTPS POST (form the server signed)──▶ S3 (drives)
server ──E2B API──▶ sandbox (brain + hand) ──every connection, egress.<domain>:1080──▶ egress (EC2) ──▶ internet   (egress_mode = proxy)
sandbox ──credential requests only, HTTPS egress.<domain>:443 (Let's Encrypt certificate), E2B adds the login──▶ egress ──▶ internet   (egress_mode = split)
egress ──mTLS server.<name>.internal:4443──▶ server        server ──mTLS egress.<name>.internal:9443──▶ egress
```

| File                 | Contents                                                                                |
| -------------------- | --------------------------------------------------------------------------------------- |
| `dns.tf`             | Records in the zone of `domain`, the certificate, the private namespace                 |
| `previous-domain.tf` | `previous_domain`: its zone and certificate, and its OAuth client document at `api.`    |
| `network.tf`         | Security groups, the load balancer, the server's rule on the database's security group  |
| `database.tf`        | The Postgres instance, its subnet group and security group                              |
| `inference.tf`       | The inference service: task, service, target groups, rules, records, its deploy role    |
| `server.tf`          | ECS cluster, ECR repository, server secret, roles, task definition, service             |
| `egress.tf`          | Egress instance, fixed address, artifacts bucket, egress secret, release SSM document   |
| `waf.tf`             | Load balancer firewall: rate limit (skips brains and the relay), blocked IPs, AWS rules |
| `app.tf`             | Site and app bucket and CloudFront distribution                                         |
| `app-function.js`    | The CloudFront function that sends each path to the site, the app or a file             |
| `drives.tf`          | Drives bucket, CORS for the app's uploads, the server's access, the `drive-access` role |
| `deploy.tf`          | The role the deploy workflow assumes with GitHub OIDC                                   |
| `bundles.tf`         | Server access to machine downloads and conditional writes in the artifacts bucket       |
| `bastion.tf`         | SSM bastion for database queries, its role and security group, one database rule        |
| `iam-readonly.tf`    | User `ren-readonly`: read-only inspection, a bastion port forward, database login       |

## Rules

1. The repository names no account. The backend and the variable values come from outside: keep `terraform.tfvars` next to the state, never in git.
2. Apply by hand from a workstation. Do not run Terraform in CI: its output is public in this repository.
3. Terraform makes the secrets but never writes their values. Set them with `aws secretsmanager put-secret-value`.
4. Terraform owns the task definition's settings; the deploy workflow owns the image. A settings change takes effect at the next deploy.

## Apply

```sh
terraform init -backend-config="bucket=<state bucket>" -backend-config="key=<key>" \
  -backend-config="region=<region>" -backend-config="dynamodb_table=<lock table>"
aws s3 cp s3://<state bucket>/<prefix>/terraform.tfvars .
terraform plan -out=plan && terraform apply plan
```

## Protect machine downloads before deployment

1. An administrator must pause deployments and drain any running releases. Restrict the deployment environment to `main` and require review of the commit and workflow on retries. Reject historical runs, including retries of individual jobs. They execute their original workflow and can still change ECS or other resources with the same environment role.
2. Apply `bundles.tf` and `deploy.tf` by hand **before** enabling the new workflow. If the artifacts bucket already has a policy outside Terraform, merge its statements and import it first. Confirm the bucket denies unconditional writes under `bundles/` and the role can list with the exact prefix `bundles/current.json`. Leave these policies in place across application reverts.
3. Enable the updated workflow and deploy the current commit of `main`. Before rollout it verifies all archives in both `parts` and the legacy `bundles` list. If a referenced archive is missing, restore its original bytes with a conditional create. If its checksum differs, stop and investigate before retrying.

For a clean installation, choose **Run workflow → initial** while the bootstrap image is selected. Before changing ECS, the workflow creates `bundles/current.json` with `pendingInstall`: the run number and the source and target image tags. A new service with zero desired tasks needs a running task after the image push; set the desired count and retry. If the image cannot start, a full forward deploy from a newer commit can replace it once ECS reports a single completed primary revision matching either recorded tag in this deployment's repository. If a rollout is still in progress, retry after it completes or rolls back. If ECS rolls back to an image that cannot start either, that rollout never completes: set the desired count to zero, wait until it completes, deploy the fix, then set the count again and retry. Publication requires a positive desired count and all requested tasks running. It replaces `pendingInstall` with the verified downloads in one conditional write. Until then, machines have no release to download. Never delete the manifest to restart an installation. A missing manifest outside bootstrap, an empty document or a list of device programs alone cannot start a release.

Writers create archives with a single `PutObject` and `If-None-Match: *`. Multipart initiation and unconditional copies are denied. Create `bundles/current.json` the same way, then update it with `If-Match` and its exact ETag. On a conflict, read again and preserve the other jobs' fields. Other writers must preserve `pendingInstall`, `parts`, `partsRun`, `legacyServer`, `legacyRun` and the legacy `bundles` list. The bucket enforces the request conditions; it cannot inspect release numbers inside JSON.

### Rolling back machine downloads

**Across the first five-part release:** Before the upgrade, verify that the running three-part release is healthy. Retain its active ECS task definition, immutable server image and versioned E2B template through the rollback window. ECR normally keeps the 20 newest images. Before updating ECS, the first forward deploy records the running revision and the checksum of the verified legacy list in `legacyServer`. The revision identifies the previous server image, template and settings together.

1. Pause merges and check that the saved revision, image, template and settings remain usable. On the current `main`, choose **Run workflow → legacy**. Keep the current source, dependencies, workflow and Terraform policies. The workflow verifies the saved release and archives, restores that task definition, checks that ECS completed the rollout and only then records `legacyRun`. If it stops before that, `bundles/current.json` is unchanged: the server that runs keeps its downloads. The old server reads the frozen `bundles` list. A rollback that was cut off after its rollout is recorded by the next forward run. Neither list nor any archive is rebuilt or replaced. A clean install without a saved three-part release cannot use this option.
2. To return, choose **Run workflow → forward** on `main`. A new push also triggers a full forward release after a manual run. The current server can read both formats. Once its rollout completes, publication advances `partsRun`. Check the running revision and that `partsRun` exceeds `legacyRun` before resuming normal deployments.

**Between five-part releases:** Revert the application change on `main` and use a new deploy run. Keep the same workflow identity: renaming or replacing the workflow can reset its counter and requires an administrator to coordinate the transition. A rerun keeps its number and can only repeat the same versions.

## Secrets

| Secret          | Keys                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<name>/server` | Each key in `server_secret_keys`. PEM values (`EGRESS_*`, `NODE_EXTRA_CA_CERTS`) become files at start                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `<name>/egress` | `ca_cert`, `cert`, `key` (mTLS with the server), `mitm_ca_cert`, `mitm_ca_key` (the sandbox CA); optional `passthrough_hosts`, a JSON array of host names whose tunnels the egress does not decrypt                                                                                                                                                                                                                                                                                                                                            |
| `<name>/deploy` | `E2B_API_KEY`, for the template build; `POSTHOG_CLI_API_KEY`, for the app's source maps (optional); for a relay on Cloudflare, `CLOUDFLARE_API_TOKEN` (see [Relay on Cloudflare](#relay-on-cloudflare)); for a brain on Cloudflare, `CLOUDFLARE_API_TOKEN` and `BRAIN_OBJECT_SETTINGS`, the worker's variables `BRAIN_PUBLIC_KEYS`, `REN_URL` and, for previews of running apps, `REN_PREVIEW_URL` (see `packages/brain/README.md`) as a JSON object (optional, with the environment variables `BRAIN_OBJECT_URL` and `CLOUDFLARE_ACCOUNT_ID`) |

The mTLS certificates: one CA signs a server certificate for `server.<name>.internal` and an egress certificate for `egress.<name>.internal`, both with `serverAuth` and `clientAuth`. The sandbox CA is separate. `repos/iron-proxy/script/certificates.ts` shows the commands.

## Egress mode

The egress serves the proxy port (1080) and the forward entry (443) in both modes. At its first request, the forward entry gets a certificate for `egress.<domain>` from Let's Encrypt and keeps it in `/var/lib/ren-egress/acme`. `egress_mode` decides only for a new sandbox generation; a sandbox keeps its mode for its life. To change it:

1. Set `egress_mode` in `terraform.tfvars`, then apply. The apply starts the server again with the new mode: the ECS service takes the new task definition.
2. Deploy, if the release also changes code.

A running sandbox keeps its mode until it sleeps. Do not destroy sandboxes by hand.

## Artifacts on Cloudflare

Apply `infra/cloudflare` first: it makes the domain's zone, the dispatch
namespace and the dispatcher. Create an account-owned token with Workers Scripts
Write. Store it as `CLOUDFLARE_API_TOKEN` in the existing server secret,
preserving its other keys. Terraform never reads the token value.

Add this to the deployment's private `terraform.tfvars`:

```hcl
artifact_cloudflare = {
  account_id = "<cloudflare-account-id>"
  namespace  = "ren-artifacts"
  domain     = "useren.site"
  names      = "<names_namespace output of infra/cloudflare>"
}
```

This selects `ARTIFACT_PROVIDER=cloudflare`, sets `CLOUDFLARE_ACCOUNT_ID`,
`ARTIFACT_CLOUDFLARE_NAMESPACE` and `ARTIFACT_DOMAIN`, and appends the token's
Secrets Manager reference to the ECS task. Other environment values and secret
references are preserved. These settings take precedence over the same keys in
`server_environment`. Leaving this variable
unset preserves the existing provider configuration.

The drives bucket expires temporary `artifact-uploads/` objects after seven days.
Retained source archives are outside that prefix; the provider keeps its
recovery state in Postgres.
The existing server bucket policy covers their access; environments must be able
to reach the bucket endpoint for presigned uploads and downloads.

Plan and apply the stack, then use the release workflow to deploy the server
image and updated task configuration. Applying Terraform does not move the ECS
service to the new task revision. Verify the complete chat-to-public-artifact
flow after deployment.

Each artifact is served at `https://<label>.<domain>/`. Switching configuration
does not migrate existing artifacts between providers, accounts, namespaces or
domains.

## Relay on Cloudflare

People's own computers keep a line open to a relay (`packages/relay`). The `relay` job of the deploy workflow puts it on Cloudflare when the running server has `DEVICE_RELAY=cloudflare`. Without that setting nobody can connect a computer, and the job only says so.

1. Create a Cloudflare token with Workers Scripts Edit for the one account. Store it as `CLOUDFLARE_API_TOKEN` in `<name>/deploy`.
2. Set the variable `CLOUDFLARE_ACCOUNT_ID` in the GitHub environment.
3. Add to `server_environment`, then apply and run the deploy workflow. `REN_URL` must be there too, with an address that Cloudflare can reach.

   ```hcl
   DEVICE_RELAY     = "cloudflare"
   DEVICE_RELAY_URL = "https://ren-relay.<account subdomain>.workers.dev"
   ```

For another address, connect a custom domain to the worker `ren-relay` one time, and use it as `DEVICE_RELAY_URL`. The job ends red when no relay answers there.

The job asks Ren for its public keys, compares the built worker and its settings with the live one, and deploys only a difference. A deploy leaves a quiet computer connected. Cloudflare closes the line of a computer in use about 5 minutes later. It connects again by itself in about 2 seconds, and a command that runs goes on; its output pauses for about 15 seconds.

**A new signing key.** Ren signs with the first key in `HAND_KEYS` (before: `ENVIRONMENT_KEYS`), and the relay must know a key before that. So add the new key as the second one, start the server again (`aws ecs update-service --cluster <name> --service server --force-new-deployment`), because a changed secret counts only from then, and run the deploy workflow. Wait 10 minutes: some of Cloudflare's locations change later, and an object in use keeps its old settings for up to 5 minutes. Then put the new key first and start the server again. A connected computer gets the new key at the first call that uses it: it answers that call with 401 and connects again.

**Another relay.** Change `DEVICE_RELAY` or `DEVICE_RELAY_URL` and deploy the server. This works in each direction, also back. From `server` the computers move at once. From Cloudflare each one asks Ren once an hour, and moves when no command runs, or after 24 hours. Until then it works through the old relay, so keep the old worker for 25 hours before you delete it. A computer notices a deleted worker after about 5 minutes and connects to the new relay; a command that runs then can be lost.

## GitHub environment

The deploy workflow runs in the environment that `github_environment` names:

| Kind     | Name                    | Value                                                                                         |
| -------- | ----------------------- | --------------------------------------------------------------------------------------------- |
| Secret   | `AWS_DEPLOY_ROLE_ARN`   | output `deploy_role_arn`                                                                      |
| Variable | `AWS_REGION`            | `region`                                                                                      |
| Variable | `DEPLOY_NAME`           | `name`                                                                                        |
| Variable | `APP_DISTRIBUTION_ID`   | output `app_distribution_id`                                                                  |
| Variable | `EGRESS_INSTANCE_ID`    | output `egress_instance_id`                                                                   |
| Variable | `CLOUDFLARE_ACCOUNT_ID` | the account of the relay on Cloudflare (optional)                                             |
| Variable | `REN_PREVIEW_URL`       | The brains’ `REN_PREVIEW_URL`, on a domain other than `<domain>` (optional)                   |
| Variable | `REN_API_URL`           | `https://api.<domain>`                                                                        |
| Variable | `REN_HOST_URL`          | CLI release origin, currently `https://useren.ai`                                             |
| Variable | `E2B_TEMPLATE_NAME`     | the brain template's name                                                                     |
| Variable | `E2B_OWNER`             | the owner tag, the same as `E2B_OWNER` of the server                                          |
| Variable | `POSTHOG_PROJECT_KEY`   | the PostHog project's `phc_` token, which is public; unset, the site and the app send nothing |
| Variable | `POSTHOG_API_HOST`      | `https://<posthog_proxy.name>.<domain>`                                                       |
| Variable | `POSTHOG_UI_HOST`       | `https://us.posthog.com`, or `https://eu.posthog.com`                                         |
| Variable | `POSTHOG_PROJECT_ID`    | the PostHog project's ID, for the source map upload                                           |
