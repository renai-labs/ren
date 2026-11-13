variable "name" {
  type        = string
  default     = "ren-v2-prod"
  description = "Prefix of every resource name, and the ECS cluster name."
}

variable "region" {
  type    = string
  default = "us-east-1"
}

variable "vpc_id" {
  type = string
}

variable "public_subnet_ids" {
  type        = list(string)
  description = "Public subnets in at least two availability zones, for the load balancer and the tasks."

  validation {
    condition     = length(var.public_subnet_ids) >= 2
    error_message = "A load balancer needs subnets in at least two availability zones."
  }
}

variable "domain" {
  type        = string
  description = "The deployment's domain, an existing public zone, for example example.com. The app serves on it; api., llm., inference. and egress. are under it."
}

variable "previous_domain" {
  type        = string
  default     = null
  description = "The deployment's previous domain, one level under `domain`, for example v2.example.com. Only api.<previous_domain>/oauth/client.json answers, with the OAuth client document the server served under it (previous-domain.tf)."
}

variable "database_identifier" {
  type        = string
  description = "The Postgres instance's identifier; its subnet group and security group are named after it."
}

variable "database_subnet_ids" {
  type        = list(string)
  description = "Private subnets of the Postgres instance."
}

variable "database_instance_class" {
  type    = string
  default = "db.t4g.medium"
}

variable "github_repository" {
  type        = string
  description = "The repository whose deploy workflow gets the deploy role, as its OIDC subject names it: owner/name, or owner@id/name@id when the owner uses immutable subjects."
}

variable "github_environment" {
  type        = string
  description = "GitHub environment the deploy job runs in. Only that environment can assume the deploy role."
}

variable "server_secret_keys" {
  type        = list(string)
  description = "Keys of the server secret (Secrets Manager JSON) that become the server's environment."
}

variable "server_environment" {
  type        = map(string)
  default     = {}
  description = "Plain environment values of the server, which are not secret."
}

variable "artifact_cloudflare" {
  type = object({
    account_id = string
    namespace  = string
    domain     = string
    names      = optional(string)
  })
  default     = null
  description = "Serve artifacts on Cloudflare Workers for Platforms at https://<label>.<domain>/. infra/cloudflare makes the namespace and the domain. Store CLOUDFLARE_API_TOKEN in the existing server secret before deploying."

  validation {
    condition     = var.artifact_cloudflare == null ? true : can(regex("^[a-f0-9]{32}$", var.artifact_cloudflare.account_id))
    error_message = "The Cloudflare account ID must be 32 lowercase hexadecimal characters."
  }
}

variable "rate_limit" {
  type        = number
  default     = 2000
  description = "Requests from one address in 5 minutes before the load balancer's firewall blocks it."
}

variable "rate_limit_exempt_hosts" {
  type        = list(string)
  default     = []
  description = "Hosts on the load balancer that brains call through the egress. The rate limit skips requests from the egress's address to them."
}

variable "blocked_ips" {
  type        = list(string)
  default     = []
  description = "IPv4 ranges (CIDR) the load balancer's firewall blocks."
}

variable "server_cpu" {
  type    = number
  default = 512
}

variable "server_memory" {
  type    = number
  default = 1024
}

variable "server_desired_count" {
  type        = number
  default     = 0
  description = "0 until the first deploy has pushed an image and the secret has values."
}

variable "egress_instance_type" {
  type    = string
  default = "t4g.small"
}

variable "egress_drain" {
  type        = string
  default     = "30s"
  description = "How long a stopping egress keeps open tunnels. With one copy, new tunnels wait this long during a deploy."
}

variable "e2b_project_id" {
  type        = string
  description = "Ren's E2B project id. The identity entry accepts tokens of this project only."

  validation {
    condition     = length(var.e2b_project_id) > 0
    error_message = "The egress does not start without the E2B project id."
  }
}

variable "egress_mode" {
  type        = string
  default     = "proxy"
  description = "proxy: all traffic of an E2B sandbox goes through the egress. split: only its credential requests do, through the identity entry. A change applies at the next deploy, to new sandboxes only; destroy the E2B sandboxes of the other mode after it."

  validation {
    condition     = contains(["proxy", "split"], var.egress_mode)
    error_message = "egress_mode is proxy or split."
  }
}

variable "posthog_proxy" {
  type = object({
    name   = string
    target = string
  })
  default     = null
  description = "PostHog's managed reverse proxy: the name under `domain` (a neutral word, not analytics or posthog) and the CNAME target PostHog shows for it. Unset, the browser sends to PostHog directly."
}

variable "inference_github_repository" {
  type        = string
  description = "The repository whose deploy workflow releases the inference service, as GitHub's OIDC subject names it."
}

variable "inference_secret_keys" {
  type = list(string)
}

variable "litellm_secret_keys" {
  type = list(string)
}

variable "inference_cpu" {
  type    = number
  default = 1024
}

variable "inference_memory" {
  type    = number
  default = 4096
}

variable "inference_desired_count" {
  type    = number
  default = 1
}
