locals {
  production_settings = {
    shared = {
      ELASTICSEARCH_URL = "https://search.example"
    }
    prod = {
      CLERK_PUBLISHABLE_KEY           = "pk_live_example"
      OBSERVABILITY_SINKS             = jsonencode(["sentry", "posthog"])
      POSTHOG_HOST                    = "https://eu.i.posthog.com"
      POSTHOG_PSEUDONYM_ACTIVE_KEY_ID = "k1"
      SENTRY_DSN                      = "https://sentry.example/0"
      SENTRY_MODE                     = "sentry"
    }
    preview = {
      TEST_ERROR_SECRET = var.TEST_ERROR_SECRET_PREVIEW
    }
  }

  sensitive_env_vars = {
    shared = {}
    prod = {
      CLERK_SECRET_KEY          = var.CLERK_SECRET_KEY_PRODUCTION
      OAK_API_KEY               = var.OAK_API_KEY_PRODUCTION
      ELASTICSEARCH_API_KEY     = var.ELASTICSEARCH_API_KEY_PRODUCTION
      POSTHOG_PROJECT_API_KEY   = var.POSTHOG_PROJECT_API_KEY_PRODUCTION
      POSTHOG_PSEUDONYM_KEYRING = var.POSTHOG_PSEUDONYM_KEYRING_PRODUCTION
    }
  }
}
