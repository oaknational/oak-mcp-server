terraform {
  required_version = ">= 1.7.0"

  cloud {
    organization = "oak-national-academy"
    workspaces {
      tags = ["repo:oak-mcp-server", "config:project"]
    }
  }
}
