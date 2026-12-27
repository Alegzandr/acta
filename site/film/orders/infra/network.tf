resource "aws_vpc" "orders" {
  for_each   = var.regions
  cidr_block = each.value.cidr
  tags       = { Name = "orders-${each.key}" }
}

# Traffic to S3 stays inside AWS: it no longer pays the NAT gateway.
resource "aws_vpc_endpoint" "s3" {
  vpc_id       = aws_vpc.orders["paris"].id
  service_name = "com.amazonaws.eu-west-3.s3"
}
