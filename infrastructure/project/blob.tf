locals {
  blob_stores = var.build_type == "function" ? {
    preview    = "oak-mcp-server-preview"
    production = "oak-mcp-server-production"
  } : {}
}

resource "vercel_blob_store" "this" {
  for_each = local.blob_stores

  name   = each.value
  access = "private"
  region = "lhr1"
}

# The connection writes BLOB_READ_WRITE_TOKEN to the project for its one environment.
resource "vercel_blob_project_connection" "server" {
  for_each = vercel_blob_store.this

  blob_store_id  = each.value.id
  project_id     = module.vercel.project_id
  env_var_prefix = "BLOB"
  environments   = [each.key]
}
