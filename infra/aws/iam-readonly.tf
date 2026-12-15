# Read-only access for agents and people who inspect production: describe, list and log calls on what this stack
# makes, a port forward to the database through the bastion, and the database login ren_readonly. The denies matter
# more than the allows: Describe* grows as AWS adds calls, so secret values, shells, remote commands and object reads
# are refused outright. Access keys are made by hand: a key in the state defeats a low-privilege user.

resource "aws_iam_user" "readonly" {
  name = "ren-readonly"
  path = "/service/"
}

resource "aws_iam_policy" "readonly" {
  name        = "ren-readonly-infra"
  path        = "/service/"
  description = "Read-only infra inspection plus a port-forward tunnel to the bastion."
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid      = "ReadOnlyAccess"
        Effect   = "Allow"
        Resource = "*"
        Action = [
          "budgets:Describe*",
          "budgets:ViewBudget",
          "ce:Describe*",
          "ce:Get*",
          "ce:List*",
          "cloudfront:Get*",
          "cloudfront:List*",
          "cloudwatch:Describe*",
          "cloudwatch:Get*",
          "cloudwatch:List*",
          "cur:Describe*",
          "cur:GetUsageReport",
          "ec2:Describe*",
          "ecr:Describe*",
          "ecr:List*",
          "ecs:Describe*",
          "ecs:List*",
          "elasticache:Describe*",
          "elasticache:List*",
          "elasticloadbalancing:Describe*",
          "events:Describe*",
          "events:List*",
          "logs:Describe*",
          "logs:FilterLogEvents",
          "logs:Get*",
          "logs:List*",
          "rds:Describe*",
          "rds:ListTagsForResource",
          "route53:Get*",
          "route53:List*",
          "s3:GetBucketLocation",
          "s3:ListAllMyBuckets",
          "s3:ListBucket",
          "secretsmanager:DescribeSecret",
          "secretsmanager:ListSecrets",
          "sns:Get*",
          "sns:List*",
          "wafv2:Get*",
          "wafv2:List*",
        ]
      },
      {
        Sid      = "ReadStackConfiguration"
        Effect   = "Allow"
        Resource = "*"
        Action = [
          "acm:Describe*",
          "acm:GetCertificate",
          "acm:List*",
          "ecr:GetLifecyclePolicy",
          "ecr:GetRepositoryPolicy",
          "iam:GetInstanceProfile",
          "iam:GetOpenIDConnectProvider",
          "iam:GetPolicy",
          "iam:GetPolicyVersion",
          "iam:GetRole",
          "iam:GetRolePolicy",
          "iam:ListAttachedRolePolicies",
          "iam:ListInstanceProfiles",
          "iam:ListOpenIDConnectProviders",
          "iam:ListRolePolicies",
          "iam:ListRoles",
          "s3:GetBucketCors",
          "s3:GetBucketOwnershipControls",
          "s3:GetBucketPolicy",
          "s3:GetBucketPublicAccessBlock",
          "s3:GetLifecycleConfiguration",
          "servicediscovery:Get*",
          "servicediscovery:List*",
          "ssm:DescribeDocument",
          "ssm:GetDocument",
          "ssm:ListDocuments",
        ]
      },
      {
        Sid      = "ReadPublicObjectsOnly"
        Effect   = "Allow"
        Action   = "s3:GetObject"
        Resource = "${aws_s3_bucket.app.arn}/*"
      },
      {
        Sid    = "StartBastionPortForward"
        Effect = "Allow"
        Action = "ssm:StartSession"
        Resource = [
          aws_instance.bastion.arn,
          "arn:aws:ssm:${var.region}::document/AWS-StartPortForwardingSessionToRemoteHost",
        ]
      },
      {
        Sid      = "EndOwnSession"
        Effect   = "Allow"
        Action   = ["ssm:ResumeSession", "ssm:TerminateSession"]
        Resource = "arn:aws:ssm:*:*:session/$${aws:username}-*"
      },
      {
        Sid      = "SessionTransport"
        Effect   = "Allow"
        Resource = "*"
        Action = [
          "ssmmessages:CreateControlChannel",
          "ssmmessages:CreateDataChannel",
          "ssmmessages:OpenControlChannel",
          "ssmmessages:OpenDataChannel",
        ]
      },
      {
        Sid      = "CheckBastionReachable"
        Effect   = "Allow"
        Action   = ["ssm:DescribeInstanceInformation", "ssm:DescribeSessions"]
        Resource = "*"
      },
      {
        Sid      = "DenySecretValues"
        Effect   = "Deny"
        Action   = "secretsmanager:GetSecretValue"
        Resource = "*"
      },
      {
        Sid    = "DenyShellDocuments"
        Effect = "Deny"
        Action = "ssm:StartSession"
        Resource = [
          "arn:aws:ssm:*::document/AWS-StartInteractiveCommand",
          "arn:aws:ssm:*::document/SSM-SessionManagerRunShell",
        ]
      },
      {
        Sid      = "DenyRemoteCommandExecution"
        Effect   = "Deny"
        Action   = "ssm:SendCommand"
        Resource = "*"
      },
      {
        Sid         = "DenyPrivateObjectReads"
        Effect      = "Deny"
        Action      = "s3:GetObject"
        NotResource = "${aws_s3_bucket.app.arn}/*"
      },
    ]
  })

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_iam_user_policy_attachment" "readonly" {
  user       = aws_iam_user.readonly.name
  policy_arn = aws_iam_policy.readonly.arn

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_iam_user_policy" "readonly_database" {
  name = "rds-connect-ren-readonly"
  user = aws_iam_user.readonly.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Sid      = "TokenLoginAsRenReadonly"
      Effect   = "Allow"
      Action   = "rds-db:connect"
      Resource = "arn:aws:rds-db:${var.region}:${data.aws_caller_identity.current.account_id}:dbuser:${aws_db_instance.database.resource_id}/ren_readonly"
    }]
  })
}
