# infra/aws

Terraform for one Ren deployment on AWS. The deploy workflow (`.github/workflows/deploy.yml`) releases code into it.

The `cli-release.yml` workflow publishes CLI binaries and the installer under `/ren/` in the app bucket. CloudFront serves those paths directly; app deploys only replace `/app/`.

The site and the app share the domain's root. The bucket holds the site's files at its root and the app's under `/app/`; the CloudFront function in `app-function.js` picks one for each page, and `packages/site/test/app-function.test.ts` tests it. Site sections (`/docs`, `/pricing` and the rest of the list in `app-function.js`) and `/home` get the site. `/` gets the app when the browser has the `ren_signed_in` cookie, which the app sets while someone is signed in, and the landing page otherwise. Other app URLs are matched against `packages/app/src/route-tree.gen.ts`, which Terraform embeds into the function. Unknown paths get a 404. An old link under `/app` redirects to the same page without `/app`. Set the server's `APP_URL` to the domain's root, with no `/app`.

A new top-level page of the site, such as `/use-cases`, needs its path in that list and a `terraform apply`, or it gets a 404. `@ren/site#check:routes`, part of `bun run lint` and `bun run check`, fails when a page is missing from the list. Site pages inside a listed section need no change. Apply Terraform when the app route tree adds or removes a public path so direct navigation matches the app build.

When changing `rate_limit`, apply Terraform first, then run the deploy workflow. Terraform updates the WAF and registers the ECS task definition with `RATE_LIMIT`; the workflow rolls the service onto that definition. After the rollout, check `GET /health` for `RateLimit-Policy`, and verify the WAF's `429` and `Retry-After` in a test deployment with a low rate limit.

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
| `waf.tf`             | Load balancer firewall: rate limit (skips brain requests), blocked IPs, AWS rules       |
| `app.tf`             | Site and app bucket and CloudFront distribution                                         |
| `app-function.js`    | The CloudFront function that sends each path to the site, the app or a file             |
| `drives.tf`          | Drives bucket, CORS for the app's uploads, the server's access, the `drive-access` role |
| `deploy.tf`          | The role the deploy workflow assumes with GitHub OIDC                                   |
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

## Secrets

| Secret          | Keys                                                                                                                                                                                                |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `<name>/server` | Each key in `server_secret_keys`. PEM values (`EGRESS_*`, `NODE_EXTRA_CA_CERTS`) become files at start                                                                                              |
| `<name>/egress` | `ca_cert`, `cert`, `key` (mTLS with the server), `mitm_ca_cert`, `mitm_ca_key` (the sandbox CA); optional `passthrough_hosts`, a JSON array of host names whose tunnels the egress does not decrypt |
| `<name>/deploy` | `E2B_API_KEY`, for the template build; `POSTHOG_CLI_API_KEY`, for the app's source maps (optional)                                                                                                  |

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

## GitHub environment

The deploy workflow runs in the environment that `github_environment` names:

| Kind     | Name                  | Value                                                                                         |
| -------- | --------------------- | --------------------------------------------------------------------------------------------- |
| Secret   | `AWS_DEPLOY_ROLE_ARN` | output `deploy_role_arn`                                                                      |
| Variable | `AWS_REGION`          | `region`                                                                                      |
| Variable | `DEPLOY_NAME`         | `name`                                                                                        |
| Variable | `APP_DISTRIBUTION_ID` | output `app_distribution_id`                                                                  |
| Variable | `EGRESS_INSTANCE_ID`  | output `egress_instance_id`                                                                   |
| Variable | `REN_API_URL`         | `https://api.<domain>`                                                                        |
| Variable | `REN_HOST_URL`        | CLI release origin, currently `https://useren.ai`                                             |
| Variable | `E2B_TEMPLATE_NAME`   | the brain template's name                                                                     |
| Variable | `E2B_OWNER`           | the owner tag, the same as `E2B_OWNER` of the server                                          |
| Variable | `POSTHOG_PROJECT_KEY` | the PostHog project's `phc_` token, which is public; unset, the site and the app send nothing |
| Variable | `POSTHOG_API_HOST`    | `https://<posthog_proxy.name>.<domain>`                                                       |
| Variable | `POSTHOG_UI_HOST`     | `https://us.posthog.com`, or `https://eu.posthog.com`                                         |
| Variable | `POSTHOG_PROJECT_ID`  | the PostHog project's ID, for the source map upload                                           |
