# Ren's code bundles for brains and hands (packages/brain/machine/bundle.ts). The deploy uploads them to
# bundles/ in the artifacts bucket and moves bundles/current.json; the server reads current.json and
# signs the links that machines download the archives from.
resource "aws_iam_role_policy" "server_task_bundles" {
  name = "bundles"
  role = aws_iam_role.server_task.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      { Effect = "Allow", Action = "s3:GetObject", Resource = "${aws_s3_bucket.artifacts.arn}/bundles/*" },
    ]
  })
}

# A rerun executes the workflow of its original commit with today's role. Enforce the write
# conditions at the bucket. Bundle writers use single PutObject requests.
resource "aws_s3_bucket_policy" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id

  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Sid       = "RequireBundleCreate"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.artifacts.arn}/bundles/*/*"
        Condition = { Null = { "s3:if-none-match" = "true" } }
      },
      {
        Sid       = "RequireConditionalManifestWrite"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.artifacts.arn}/bundles/current.json"
        Condition = {
          Null = { "s3:if-match" = "true", "s3:if-none-match" = "true" }
        }
      },
      {
        Sid       = "RequireSpecificManifestETag"
        Effect    = "Deny"
        Principal = "*"
        Action    = "s3:PutObject"
        Resource  = "${aws_s3_bucket.artifacts.arn}/bundles/current.json"
        Condition = { StringEquals = { "s3:if-match" = "*" } }
      },
    ]
  })

  depends_on = [aws_s3_bucket_public_access_block.artifacts]
}
