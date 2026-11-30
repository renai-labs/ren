# The deployment's previous name answers one address: its OAuth client document. MCP servers that
# know Ren by that document's URL (its client ID) can read it again on a token refresh, and a refresh
# fails without it. Every other address under the previous name gets the listener's 404. Remove
# `previous_domain` when no OAuth connection holds the previous client ID.
locals {
  previous = var.previous_domain == null ? toset([]) : toset([var.previous_domain])
}

resource "aws_route53_zone" "previous" {
  for_each = local.previous

  name    = each.value
  comment = "${var.name}: the previous OAuth client document."
}

resource "aws_route53_record" "previous_delegation" {
  for_each = local.previous

  zone_id = data.aws_route53_zone.this.zone_id
  name    = each.value
  type    = "NS"
  ttl     = 300
  records = aws_route53_zone.previous[each.value].name_servers
}

resource "aws_acm_certificate" "previous" {
  for_each = local.previous

  domain_name               = each.value
  subject_alternative_names = ["*.${each.value}"]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }
}

# The apex and its wildcard validate through one identical record. ACM renews through it too.
resource "aws_route53_record" "previous_certificate_validation" {
  for_each = {
    for option in flatten([for certificate in aws_acm_certificate.previous : certificate.domain_validation_options]) :
    option.domain_name => option if contains(local.previous, option.domain_name)
  }

  zone_id         = aws_route53_zone.previous[each.key].zone_id
  name            = each.value.resource_record_name
  type            = each.value.resource_record_type
  ttl             = 60
  records         = [each.value.resource_record_value]
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "previous" {
  for_each = local.previous

  certificate_arn         = aws_acm_certificate.previous[each.value].arn
  validation_record_fqdns = [aws_route53_record.previous_certificate_validation[each.value].fqdn]
}

resource "aws_route53_record" "previous_api" {
  for_each = local.previous

  zone_id = aws_route53_zone.previous[each.value].zone_id
  name    = "api.${each.value}"
  type    = "A"

  alias {
    name                   = aws_lb.this.dns_name
    zone_id                = aws_lb.this.zone_id
    evaluate_target_health = false
  }
}

resource "aws_lb_listener_certificate" "previous" {
  for_each = local.previous

  listener_arn    = aws_lb_listener.https.arn
  certificate_arn = aws_acm_certificate_validation.previous[each.value].certificate_arn
}

# The document the server served under the previous name (oauth.ts), as a fixed response: no request
# reaches the server.
resource "aws_lb_listener_rule" "previous_oauth_client" {
  for_each = local.previous

  listener_arn = aws_lb_listener.https.arn
  priority     = 5

  condition {
    host_header {
      values = ["api.${each.value}"]
    }
  }

  condition {
    path_pattern {
      values = ["/oauth/client.json"]
    }
  }

  action {
    type = "fixed-response"

    fixed_response {
      content_type = "application/json"
      status_code  = "200"
      message_body = jsonencode({
        client_id                  = "https://api.${each.value}/oauth/client.json"
        client_name                = "Ren"
        redirect_uris              = ["https://api.${each.value}/oauth/callback"]
        grant_types                = ["authorization_code", "refresh_token"]
        response_types             = ["code"]
        token_endpoint_auth_method = "none"
      })
    }
  }
}
