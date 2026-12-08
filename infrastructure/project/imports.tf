# Temporary: brings the existing protection bypass under the
# vercel_project_protection_bypass resource that vercel_project v4.0.0
# creates, so the bypass secret doesn't change. Remove this block and
# var.protection_bypass_import_id after each workspace has applied it.
import {
  for_each = nonsensitive(var.protection_bypass_import_id == null) ? toset([]) : toset(["existing"])

  to = module.vercel.vercel_project_protection_bypass.this[0]
  id = var.protection_bypass_import_id
}
