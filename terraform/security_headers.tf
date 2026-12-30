# Reuse the shared Cognotik static-tool security headers policy (compatible CSP + frame-ancestors)
# to conserve AWS's 20-policy custom CloudFront Response Headers Policy account quota.
data "aws_cloudfront_response_headers_policy" "security_headers" {
  name = "ecdc-cognotik-com-security-headers"
}
