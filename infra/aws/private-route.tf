# A second, internal load balancer for the traffic that never needs the internet: the egress, the
# server, the inference tasks and the integrations service reach api., llm., inference. and mcp.
# through it. The public load balancer (network.tf) and its WAF stay as they are for everyone else.
#
# The egress refuses every private address, so that sandboxes cannot reach the VPC. It allows
# exactly the two subnets below (`upstream_allow_cidrs`), which hold nothing but this load balancer.

locals {
  # Unused ranges of the VPC. The subnets hold only the internal load balancer.
  internal_load_balancer_cidrs = {
    "${var.region}a" = "172.31.100.0/27"
    "${var.region}b" = "172.31.100.32/27"
  }
}

resource "aws_subnet" "internal_load_balancer" {
  for_each = local.internal_load_balancer_cidrs

  vpc_id                  = var.vpc_id
  availability_zone       = each.key
  cidr_block              = each.value
  map_public_ip_on_launch = false

  tags = {
    Name = "${var.name}-internal-lb-${each.key}"
  }
}

resource "aws_security_group" "internal_load_balancer" {
  name_prefix = "${var.name}-internal-alb-"
  description = "${var.name} internal load balancer: HTTPS from the egress, the server and the inference tasks, and from the security groups of other stacks that add their own rule."
  vpc_id      = var.vpc_id

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_vpc_security_group_ingress_rule" "internal_load_balancer" {
  for_each = {
    egress    = aws_security_group.egress.id
    server    = aws_security_group.server.id
    inference = aws_security_group.inference.id
  }

  security_group_id            = aws_security_group.internal_load_balancer.id
  referenced_security_group_id = each.value
  ip_protocol                  = "tcp"
  from_port                    = 443
  to_port                      = 443
  description                  = "HTTPS from ${var.name} ${each.key}"
}

resource "aws_vpc_security_group_egress_rule" "internal_load_balancer" {
  security_group_id = aws_security_group.internal_load_balancer.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "-1"
}

# The tasks take the internal load balancer's traffic on the ports of the public one.
resource "aws_vpc_security_group_ingress_rule" "server_from_internal_load_balancer" {
  security_group_id            = aws_security_group.server.id
  referenced_security_group_id = aws_security_group.internal_load_balancer.id
  ip_protocol                  = "tcp"
  from_port                    = 4100
  to_port                      = 4100
  description                  = "API from the internal load balancer"
}

resource "aws_vpc_security_group_ingress_rule" "inference_from_internal_load_balancer" {
  for_each = toset(["4097", "4000"])

  security_group_id            = aws_security_group.inference.id
  referenced_security_group_id = aws_security_group.internal_load_balancer.id
  ip_protocol                  = "tcp"
  from_port                    = tonumber(each.value)
  to_port                      = tonumber(each.value)
  description                  = "From the internal load balancer"
}

resource "aws_lb" "internal" {
  name                       = "${var.name}-internal"
  load_balancer_type         = "application"
  internal                   = true
  security_groups            = [aws_security_group.internal_load_balancer.id]
  subnets                    = [for subnet in aws_subnet.internal_load_balancer : subnet.id]
  idle_timeout               = 600
  enable_deletion_protection = true
}

resource "aws_lb_listener" "internal_https" {
  load_balancer_arn = aws_lb.internal.arn
  port              = 443
  protocol          = "HTTPS"
  ssl_policy        = "ELBSecurityPolicy-TLS13-1-2-2021-06"
  certificate_arn   = aws_acm_certificate_validation.this.certificate_arn

  default_action {
    type = "fixed-response"

    fixed_response {
      content_type = "text/plain"
      message_body = "Not Found"
      status_code  = "404"
    }
  }
}

# One target group per service for this load balancer: a target group serves one load balancer.
# Health checks as the public ones (server.tf, inference.tf).
resource "aws_lb_target_group" "internal_server" {
  name                 = "${var.name}-server-int"
  vpc_id               = var.vpc_id
  port                 = 4100
  protocol             = "HTTP"
  target_type          = "ip"
  deregistration_delay = 30

  health_check {
    path                = "/health"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
    matcher             = "200"
  }
}

resource "aws_lb_target_group" "internal_inference" {
  name                 = "${var.name}-inference-int"
  vpc_id               = var.vpc_id
  port                 = 4097
  protocol             = "HTTP"
  target_type          = "ip"
  deregistration_delay = 30

  health_check {
    path                = "/health"
    interval            = 15
    timeout             = 5
    healthy_threshold   = 2
    unhealthy_threshold = 3
    matcher             = "200"
  }
}

resource "aws_lb_target_group" "internal_litellm" {
  name                 = "${var.name}-litellm-int"
  vpc_id               = var.vpc_id
  port                 = 4000
  protocol             = "HTTP"
  target_type          = "ip"
  deregistration_delay = 120

  health_check {
    path                = "/health/liveliness"
    interval            = 30
    timeout             = 10
    healthy_threshold   = 2
    unhealthy_threshold = 3
    matcher             = "200"
  }
}

# The rules of the public listener (server.tf, inference.tf), with the same priorities.
resource "aws_lb_listener_rule" "internal_server" {
  listener_arn = aws_lb_listener.internal_https.arn
  priority     = 10

  condition {
    host_header {
      values = ["api.${var.domain}"]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.internal_server.arn
  }
}

resource "aws_lb_listener_rule" "internal_inference" {
  listener_arn = aws_lb_listener.internal_https.arn
  priority     = 20

  condition {
    host_header {
      values = ["inference.${var.domain}"]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.internal_inference.arn
  }
}

resource "aws_lb_listener_rule" "internal_gateway_api" {
  listener_arn = aws_lb_listener.internal_https.arn
  priority     = 25

  condition {
    host_header {
      values = ["llm.${var.domain}"]
    }
  }

  condition {
    path_pattern {
      values = ["/v1/catalog", "/v1/search", "/v1/search/providers"]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.internal_inference.arn
  }
}

resource "aws_lb_listener_rule" "internal_litellm" {
  listener_arn = aws_lb_listener.internal_https.arn
  priority     = 30

  condition {
    host_header {
      values = ["llm.${var.domain}"]
    }
  }

  action {
    type             = "forward"
    target_group_arn = aws_lb_target_group.internal_litellm.arn
  }
}
