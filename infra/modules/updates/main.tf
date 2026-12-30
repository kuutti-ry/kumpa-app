# Production's app updates (#906, ADR-088): a private bucket CI writes signed
# updates into, and one CloudFront distribution of its own in front, at
# updates.<domain>. Not the photos' distribution (ADR-005): these files are
# public, and the photos' are behind signed links and a rate rule. Nothing
# here can sign or check anything: the phone does the checking, against the
# root certificate it was built with. No access log, since one would keep the
# address of every phone at every start; the billing alarm sees a flood.

data "aws_caller_identity" "current" {}

locals {
  name        = "${var.project}-${var.environment}"
  account_id  = data.aws_caller_identity.current.account_id
  bucket_name = "${var.project}-updates-${var.environment}-${local.account_id}"
}

# ---------------------------------------------------------------------------
# The bucket. Private; the only reader is the distribution (origin access
# control). What is in it (.github/scripts/updates-upload.sh):
#   manifest/<platform>/<runtime>  the newest signed update for one native build
#   assets/, bundles/              its files, named by their hash, never changed
#   history/<name>/<platform>      every signed update, for a rollback to read
# Versioning stays off: only manifest/ is ever written over, and what it held
# before is in history/. Nothing expires, for the same reason: a year of
# updates is a few gigabytes.
# ---------------------------------------------------------------------------

resource "aws_s3_bucket" "updates" {
  bucket = local.bucket_name

  tags = { Name = local.bucket_name }
}

resource "aws_s3_bucket_public_access_block" "updates" {
  bucket = aws_s3_bucket.updates.id

  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "updates" {
  bucket = aws_s3_bucket.updates.id

  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "updates" {
  bucket = aws_s3_bucket.updates.id

  # SSE-S3; a bucket key is an SSE-KMS construct and has no place here.
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_versioning" "updates" {
  bucket = aws_s3_bucket.updates.id

  versioning_configuration {
    status = "Disabled"
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "updates" {
  bucket = aws_s3_bucket.updates.id

  # CI uploads whole files; a multipart upload left behind by a cancelled job is garbage after a day.
  rule {
    id     = "abort-incomplete-multipart"
    status = "Enabled"

    filter {}

    abort_incomplete_multipart_upload {
      days_after_initiation = 1
    }
  }
}

# ---------------------------------------------------------------------------
# How the distribution reads and answers.
# ---------------------------------------------------------------------------

resource "aws_cloudfront_origin_access_control" "updates" {
  name                              = "${local.name}-updates"
  description                       = "The distribution reads the updates' bucket; nothing else does"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# The files never change under their names: a year at the edge, as CI says at
# the upload, and compressed there, but for the code, which CI compressed.
data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

# The manifest is what changes. A minute at the edge at most, whatever the
# object says, so a deploy and a rollback reach every phone within it.
resource "aws_cloudfront_cache_policy" "manifest" {
  name        = "${local.name}-updates-manifest"
  comment     = "The newest signed update, for a minute (ADR-088)"
  min_ttl     = 0
  default_ttl = 60
  max_ttl     = 60

  parameters_in_cache_key_and_forwarded_to_origin {
    cookies_config {
      cookie_behavior = "none"
    }
    headers_config {
      header_behavior = "none"
    }
    query_strings_config {
      query_string_behavior = "none"
    }
  }
}

# Without the protocol's version the phones refuse the answer, and S3 has no
# way to say it (ADR-088 §3).
resource "aws_cloudfront_response_headers_policy" "updates" {
  name    = "${local.name}-updates"
  comment = "What the Expo Updates protocol asks of an answer (ADR-088)"

  custom_headers_config {
    items {
      header   = "expo-protocol-version"
      value    = "1"
      override = true
    }

    items {
      header   = "expo-sfv-version"
      value    = "0"
      override = true
    }
  }

  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 63072000
      include_subdomains         = true
      preload                    = true
      override                   = true
    }

    content_type_options {
      override = true
    }
  }
}

# Names the manifest for the phone that asks (manifest.js), tested with the
# rest of the way in packages/signed-updates.
resource "aws_cloudfront_function" "manifest" {
  name    = "${local.name}-updates-manifest"
  comment = "Finds the signed update for a platform and a runtime version (ADR-088)"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = file("${path.module}/manifest.js")
}

# ---------------------------------------------------------------------------
# The certificate for the name, in us-east-1 as CloudFront requires, validated
# by a record in the zone.
# ---------------------------------------------------------------------------

resource "aws_acm_certificate" "updates" {
  provider = aws.us_east_1

  domain_name               = var.updates_fqdn
  subject_alternative_names = [var.updates_fqdn]
  validation_method         = "DNS"

  lifecycle {
    create_before_destroy = true
  }

  tags = { Name = var.updates_fqdn }
}

resource "aws_route53_record" "validation" {
  for_each = {
    for dvo in aws_acm_certificate.updates.domain_validation_options : dvo.domain_name => {
      name   = dvo.resource_record_name
      record = dvo.resource_record_value
      type   = dvo.resource_record_type
    }
  }

  zone_id         = var.zone_id
  name            = each.value.name
  type            = each.value.type
  ttl             = 60
  records         = [each.value.record]
  allow_overwrite = true
}

resource "aws_acm_certificate_validation" "updates" {
  provider = aws.us_east_1

  certificate_arn         = aws_acm_certificate.updates.arn
  validation_record_fqdns = [for record in aws_route53_record.validation : record.fqdn]
}

# ---------------------------------------------------------------------------
# The distribution.
# ---------------------------------------------------------------------------

resource "aws_cloudfront_distribution" "this" {
  enabled         = true
  is_ipv6_enabled = true
  comment         = "${local.name}: the app's signed updates (ADR-088)"
  http_version    = "http2and3"
  # Europe and North America, as the API's distribution (modules/media).
  price_class = "PriceClass_100"
  aliases     = [var.updates_fqdn]

  origin {
    origin_id                = "updates"
    domain_name              = aws_s3_bucket.updates.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.updates.id
  }

  ordered_cache_behavior {
    path_pattern               = "/manifest"
    target_origin_id           = "updates"
    viewer_protocol_policy     = "https-only"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = aws_cloudfront_cache_policy.manifest.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.updates.id
    compress                   = false

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.manifest.arn
    }
  }

  default_cache_behavior {
    target_origin_id           = "updates"
    viewer_protocol_policy     = "https-only"
    allowed_methods            = ["GET", "HEAD"]
    cached_methods             = ["GET", "HEAD"]
    cache_policy_id            = data.aws_cloudfront_cache_policy.caching_optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.updates.id
    compress                   = true
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.updates.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }

  tags = { Name = "${local.name}-updates" }
}

# Only this distribution reads the bucket, and not its history: an update that
# was taken back is nobody's to fetch.
data "aws_iam_policy_document" "bucket" {
  statement {
    sid     = "CloudFrontRead"
    effect  = "Allow"
    actions = ["s3:GetObject"]
    resources = [
      for folder in ["manifest", "assets", "bundles"] : "${aws_s3_bucket.updates.arn}/${folder}/*"
    ]

    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }

    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.this.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "updates" {
  bucket = aws_s3_bucket.updates.id
  policy = data.aws_iam_policy_document.bucket.json

  depends_on = [aws_s3_bucket_public_access_block.updates]
}

resource "aws_route53_record" "updates" {
  for_each = toset(["A", "AAAA"])

  zone_id = var.zone_id
  name    = var.updates_fqdn
  type    = each.key

  alias {
    name                   = aws_cloudfront_distribution.this.domain_name
    zone_id                = aws_cloudfront_distribution.this.hosted_zone_id
    evaluate_target_health = false
  }
}

# ---------------------------------------------------------------------------
# The alarm. A phone that gets no answer goes on with what it has, and says
# nothing: this is the only word of it between deploys, each of which asks as
# a phone does. On 5xx alone: a stranger's path and a native build without an
# update yet are 4xx, and with few phones one of them is most of the traffic.
# Cost: 0.10 USD a month; the metric is CloudFront's own.
# ---------------------------------------------------------------------------

resource "aws_cloudwatch_metric_alarm" "errors" {
  provider = aws.us_east_1

  alarm_name          = "${local.name}-updates-errors"
  alarm_description   = "More than one in twenty requests for the app's updates failed for 15 minutes (#906, ADR-088). First steps: docs/runbooks/alerts.md."
  namespace           = "AWS/CloudFront"
  metric_name         = "5xxErrorRate"
  dimensions          = { DistributionId = aws_cloudfront_distribution.this.id, Region = "Global" }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  threshold           = 5
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching" # no phone asked
  alarm_actions       = [var.alerts_topic_arn]
  ok_actions          = [var.alerts_topic_arn]
}
