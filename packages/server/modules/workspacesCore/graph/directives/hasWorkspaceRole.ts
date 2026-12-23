import { defaultFieldResolver } from 'graphql'
import { mapSchema, getDirective, MapperKind } from '@graphql-tools/utils'
import type { GraphqlDirectiveBuilder } from '@/modules/core/graph/helpers/directiveHelper'
import type { AuthorizeResolver } from '@/modules/shared/domain/operations'
import { authorizeResolver } from '@/modules/shared'
import { ForbiddenError } from '@/modules/shared/errors'
import { WorkspaceRole } from '@/modules/core/graph/generated/graphql'
import type { WorkspaceRoles } from '@speckle/shared'
import { Roles } from '@speckle/shared'

const workspaceRoleValues: Record<WorkspaceRole, WorkspaceRoles> = {
  [WorkspaceRole.Admin]: Roles.Workspace.Admin,
  [WorkspaceRole.Member]: Roles.Workspace.Member,
  [WorkspaceRole.Guest]: Roles.Workspace.Guest
}

/**
 * Ensure that the user has the specified WORKSPACE role for the parent workspace
 *
 * Note: Only checked on Workspace type fields!
 */
export const hasWorkspaceRole = (
  deps: { authorizeResolver: AuthorizeResolver } = { authorizeResolver }
): ReturnType<GraphqlDirectiveBuilder> => {
  const directiveName = 'hasWorkspaceRole'
  return {
    typeDefs: `
        enum WorkspaceRole {
          ADMIN
          MEMBER
          GUEST
        }

        """
        Ensure that the user has the specified WORKSPACE role for the parent workspace

        Note: Only checked on Workspace type fields!
        """
        directive @${directiveName}(role: WorkspaceRole!) on FIELD_DEFINITION
      `,
    schemaTransformer: (schema) =>
      mapSchema(schema, {
        [MapperKind.OBJECT_FIELD]: (fieldConfig) => {
          const directive = getDirective(schema, fieldConfig, directiveName)?.[0]
          if (!directive) return undefined

          const requiredRole = workspaceRoleValues[directive.role as WorkspaceRole]

          const { resolve = defaultFieldResolver } = fieldConfig
          fieldConfig.resolve = async function (...args) {
            const [parent, , context, info] = args

            // Validate workspace role only if parent is a Workspace type
            if (info.parentType?.name === 'Workspace' && parent) {
              if (!parent.id) {
                throw new ForbiddenError(
                  'Unexpected access of unidentifiable workspace'
                )
              }

              if (!context.userId) {
                throw new ForbiddenError(
                  'User must be authenticated to access this data'
                )
              }

              await deps.authorizeResolver(
                context.userId,
                parent.id,
                requiredRole,
                context.resourceAccessRules
              )
            }

            return await resolve.apply(this, args)
          }

          return fieldConfig
        }
      })
  }
}
