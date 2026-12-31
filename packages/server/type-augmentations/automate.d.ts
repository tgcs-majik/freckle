declare module 'express-session' {
  interface SessionData {
    /**
     * Slug of the workspace the automate function creator auth flow started from,
     * set in modules/automate/rest/authGithubApp.ts
     */
    workspaceSlug?: string
  }
}

export {}
