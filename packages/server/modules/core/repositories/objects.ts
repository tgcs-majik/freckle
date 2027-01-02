import type { Optional } from '@speckle/shared'
import { knex, Objects } from '@/modules/core/dbSchema'
import type { ObjectRecord } from '@/modules/core/helpers/types'
import type { BatchedSelectOptions } from '@/modules/shared/helpers/dbHelper'
import {
  decodeCompositeCursor,
  encodeCompositeCursor,
  executeBatchedSelect,
  streamRows
} from '@/modules/shared/helpers/dbHelper'
import type { Knex } from 'knex'
import type {
  GetBatchedStreamObjects,
  GetFormattedObject,
  GetObject,
  GetObjectChildren,
  GetObjectChildrenQuery,
  GetObjectChildrenStream,
  GetObjectsStream,
  GetStreamObjectCount,
  GetStreamObjects,
  HasObjects,
  StoreObjects,
  StoreObjectsIfNotFound,
  StoreSingleObjectIfNotFound
} from '@/modules/core/domain/objects/operations'
import type { SpeckleObject } from '@/modules/core/domain/objects/types'
import type { SetOptional } from 'type-fest'
import { get, isNil, isString, set, toNumber } from 'lodash-es'
import { UserInputError } from '@/modules/core/errors/userinput'

const tables = {
  objects: (db: Knex) => db<ObjectRecord>(Objects.name)
}

/** The ids of all objects below an object, and how deep they are */
const closureOf = (params: { streamId: string; objectId: string }) =>
  knex.raw(
    `SELECT objects.id as parent, d.key as child, d.value::numeric as mindepth, objects."streamId"
    FROM objects
    JOIN jsonb_each_text(objects.data->'__closure') d ON true
    where objects."streamId" = ? and objects.id = ?`,
    [params.streamId, params.objectId]
  )

export const getStreamObjectsFactory =
  (deps: { db: Knex }): GetStreamObjects =>
  async (streamId: string, objectIds: string[]): Promise<ObjectRecord[]> => {
    if (!objectIds?.length) return []

    const q = tables
      .objects(deps.db)
      .where(Objects.col.streamId, streamId)
      .whereIn(Objects.col.id, objectIds)

    return await q
  }

export const getObjectFactory =
  (deps: { db: Knex }): GetObject =>
  async (objectId: string, streamId: string): Promise<Optional<ObjectRecord>> => {
    return await tables
      .objects(deps.db)
      .where(Objects.col.id, objectId)
      .andWhere(Objects.col.streamId, streamId)
      .first()
  }

export const getFormattedObjectFactory =
  (deps: { db: Knex }): GetFormattedObject =>
  async ({ streamId, objectId }) => {
    const res = await tables
      .objects(deps.db)
      .where({ streamId, id: objectId })
      .select('*')
      .first()
    if (!res) return null

    // TODO: Why tho? A lot if not most of places already just use getObjectFactory,
    const finalRes: SetOptional<typeof res, 'streamId'> = res
    if (finalRes.data) finalRes.data.totalChildrenCount = res.totalChildrenCount // move this back
    delete finalRes.streamId // backwards compatibility

    return finalRes
  }

export const getBatchedStreamObjectsFactory =
  (deps: { db: Knex }): GetBatchedStreamObjects =>
  (streamId: string, options?: Partial<BatchedSelectOptions>) => {
    const baseQuery = tables
      .objects(deps.db)
      .select<ObjectRecord[]>('*')
      .where(Objects.col.streamId, streamId)
      .orderBy(Objects.col.id)

    return executeBatchedSelect(baseQuery, options)
  }

export const getStreamObjectCountFactory =
  (deps: { db: Knex }): GetStreamObjectCount =>
  async ({ streamId }) => {
    const [res] = await tables
      .objects(deps.db)
      .where(Objects.col.streamId, streamId)
      .count()

    return parseInt(res.count as string)
  }

export const insertObjectsFactory =
  (deps: { db: Knex }): StoreObjects =>
  async (objects: ObjectRecord[], options?: Partial<{ trx: Knex.Transaction }>) => {
    const q = tables.objects(deps.db).insert(objects)
    if (options?.trx) q.transacting(options.trx)
    return await q
  }

export const storeSingleObjectIfNotFoundFactory =
  (deps: { db: Knex }): StoreSingleObjectIfNotFound =>
  async (insertionObject) => {
    await tables
      .objects(deps.db)
      .insert(
        // knex is bothered by string being inserted into jsonb, which is actually fine
        insertionObject as SpeckleObject
      )
      .onConflict()
      .ignore()
  }

export const storeObjectsIfNotFoundFactory =
  (deps: { db: Knex }): StoreObjectsIfNotFound =>
  async (batch) => {
    await tables
      .objects(deps.db)
      .insert(
        // knex is bothered by string being inserted into jsonb, which is actually fine
        batch as SpeckleObject[]
      )
      .onConflict()
      .ignore()
  }

export const getObjectChildrenStreamFactory =
  (deps: { db: Knex }): GetObjectChildrenStream =>
  async ({ streamId, objectId }) => {
    const q = deps.db.with('object_children_closure', closureOf({ streamId, objectId }))
    q.select('id')
    q.select(knex.raw('data::text as "dataText"'))
    q.from('object_children_closure')

    q.rightJoin('objects', function () {
      this.on('objects.streamId', '=', 'object_children_closure.streamId').andOn(
        'objects.id',
        '=',
        'object_children_closure.child'
      )
    })
      .where(
        knex.raw('object_children_closure."streamId" = ? AND parent = ?', [
          streamId,
          objectId
        ])
      )
      .orderBy('objects.id')
    return streamRows(q, 500)
  }

export const getObjectsStreamFactory =
  (deps: { db: Knex }): GetObjectsStream =>
  async ({ streamId, objectIds }) => {
    const res = tables
      .objects(deps.db)
      .whereIn('id', objectIds)
      .andWhere('streamId', streamId)
      .orderBy('id')
      .select(
        knex.raw(
          '"id", "speckleType", "totalChildrenCount", "totalChildrenCountByDepth", "createdAt", data::text as "dataText"'
        )
      )
    return streamRows(res, 500)
  }

export const getProjectObjectStreamFactory =
  (deps: { db: Knex }) =>
  ({ projectId, objectIds }: { projectId: string; objectIds: string[] }) => {
    const res = tables
      .objects(deps.db)
      .whereIn('id', objectIds)
      .andWhere({ streamId: projectId })
      .orderBy('id')
      .select(knex.raw('"id", data::text as "dataText"'))
    return streamRows(res, 100)
  }

export const hasObjectsFactory =
  (deps: { db: Knex }): HasObjects =>
  async ({ streamId, objectIds }) => {
    const dbRes = await tables
      .objects(deps.db)
      .whereIn('id', objectIds)
      .andWhere('streamId', streamId)
      .select('id')

    const res: Record<string, boolean> = {}
    // eslint-disable-next-line @typescript-eslint/no-for-in-array
    for (const i in objectIds) {
      res[objectIds[i]] = false
    }
    // eslint-disable-next-line @typescript-eslint/no-for-in-array
    for (const i in dbRes) {
      res[dbRes[i].id] = true
    }
    return res
  }

export const getObjectChildrenFactory =
  (deps: { db: Knex }): GetObjectChildren =>
  async ({ streamId, objectId, limit, depth, select, cursor }) => {
    limit = toNumber(limit || 0) || 50
    depth = toNumber(depth || 0) || 1000

    let fullObjectSelect = false

    const q = deps.db.with('object_children_closure', closureOf({ streamId, objectId }))

    if (Array.isArray(select)) {
      select.forEach((field, index) => {
        q.select(
          knex.raw('jsonb_path_query(data, :path) as :name:', {
            path: '$.' + field,
            name: '' + index
          })
        )
      })
    } else {
      fullObjectSelect = true
      q.select('data')
    }

    q.select('id')
    q.select('createdAt')
    q.select('speckleType')
    q.select('totalChildrenCount')

    q.from('object_children_closure')

    q.rightJoin('objects', function () {
      this.on('objects.streamId', '=', 'object_children_closure.streamId').andOn(
        'objects.id',
        '=',
        'object_children_closure.child'
      )
    })
      .where(
        knex.raw('object_children_closure."streamId" = ? AND parent = ?', [
          streamId,
          objectId
        ])
      )
      .andWhere(knex.raw('object_children_closure.mindepth < ?', [depth]))
      .andWhere(knex.raw('id > ?', [cursor ? cursor : '0']))
      .orderBy('objects.id')
      .limit(limit)

    const rows = await q

    if (rows.length === 0) {
      return { objects: rows, cursor: null }
    }

    if (!fullObjectSelect)
      rows.forEach((o, i, arr) => {
        const no = {
          id: o.id,
          createdAt: o.createdAt,
          speckleType: o.speckleType,
          totalChildrenCount: o.totalChildrenCount,
          data: {}
        }
        let k = 0
        for (const field of select || []) {
          set(no.data, field, o[k++])
        }
        arr[i] = no
      })

    const lastId = rows[rows.length - 1].id
    return { objects: rows, cursor: lastId }
  }

/** Objects whose field is null have no value, as those that do not have the field */
const withoutNull = (sql: string) => `nullif(${sql}, 'null'::jsonb)`

/**
 * This query is inefficient on larger sets (n * 10k objects) as we need to return the total count on an arbitrarily (user) defined selection of objects.
 * A possible future optimisation route would be to cache the total count of a query (as objects are immutable, it will not change) on a first run, and, if found on a subsequent round, do a simpler query and merge the total count result.
 */
export const getObjectChildrenQueryFactory =
  (deps: { db: Knex }): GetObjectChildrenQuery =>
  async (params) => {
    const { streamId, objectId, select, query } = params

    const limit = toNumber(params.limit || 0) || 50
    const depth = toNumber(params.depth || 0) || 1000
    const orderBy = params.orderBy || { field: 'id', direction: 'asc' }

    // Made below, from the last object of a page
    const cursor = decodeCompositeCursor<{ value: unknown; lastSeenId: string }>(
      params.cursor,
      (c) => isString(get(c, 'lastSeenId'))
    )
    const descending = orderBy.direction?.toLowerCase() === 'desc'
    const direction = descending ? 'desc' : 'asc'

    // Flag that keeps track of whether we select the whole "data" part of an object or not
    let fullObjectSelect = false
    if (Array.isArray(select)) {
      // if we order by a field that we do not select, select it!
      if (orderBy && select.indexOf(orderBy.field) === -1) {
        select.push(orderBy.field)
      }
      // // always add the id!
      // if ( select.indexOf( 'id' ) === -1 ) select.unshift( 'id' )
    } else {
      fullObjectSelect = true
    }

    const operatorsWhitelist = ['=', '>', '>=', '<', '<=', '!=']

    const mainQuery = deps.db
      .with('object_children_closure', closureOf({ streamId, objectId }))
      .with('objs', (cteInnerQuery) => {
        // always select the id
        cteInnerQuery.select('id').from('object_children_closure')
        cteInnerQuery.select('createdAt')
        cteInnerQuery.select('speckleType')
        cteInnerQuery.select('totalChildrenCount')

        // if there are any select fields, add them
        if (Array.isArray(select)) {
          select.forEach((field, index) => {
            cteInnerQuery.select(
              knex.raw('jsonb_path_query(data, :path) as :name:', {
                path: '$.' + field,
                name: '' + index
              })
            )
          })
          // otherwise, get the whole object, as stored in the jsonb column
        } else {
          cteInnerQuery.select('data')
        }

        // join on objects table
        cteInnerQuery
          .join('objects', function () {
            this.on('objects.streamId', '=', 'object_children_closure.streamId').andOn(
              'objects.id',
              '=',
              'object_children_closure.child'
            )
          })
          .where('object_children_closure.streamId', streamId)
          .andWhere('parent', objectId)
          .andWhere('mindepth', '<', depth)

        // Add user provided filters/queries.
        if (Array.isArray(query) && query.length > 0) {
          cteInnerQuery.andWhere((nestedWhereQuery) => {
            query.forEach((statement, index) => {
              let castType = 'text'
              if (typeof statement.value === 'string') castType = 'text'
              if (typeof statement.value === 'boolean') castType = 'boolean'
              if (typeof statement.value === 'number') castType = 'numeric'

              if (operatorsWhitelist.indexOf(statement.operator) === -1)
                throw new UserInputError('Invalid operator for query')

              // Determine the correct where clause (where, and where, or where)
              let whereClause: keyof typeof nestedWhereQuery
              if (index === 0) whereClause = 'where'
              else if (statement.verb && statement.verb.toLowerCase() === 'or')
                whereClause = 'orWhere'
              else whereClause = 'andWhere'

              // Note: castType is generated from the statement's value and operators are matched against a whitelist.
              // Strings are compared as JSON, as that is what jsonb_path_query_first returns (`bar` is actually `"bar"`).
              nestedWhereQuery[whereClause](
                knex.raw(
                  `jsonb_path_query_first( data, ? )::${castType} ${statement.operator} ? `,
                  [
                    '$.' + statement.field,
                    castType === 'text'
                      ? JSON.stringify(statement.value ?? null)
                      : statement.value
                  ]
                )
              )
            })
          })
        }

        if (orderBy.field === 'id') {
          cteInnerQuery.orderBy('id', direction)
        } else {
          cteInnerQuery.orderByRaw(
            knex.raw(
              `${withoutNull('jsonb_path_query_first(data, ?)')} ${direction}, id asc`,
              ['$.' + orderBy.field]
            )
          )
        }
      })
      .select('*')
      .from('objs')
      .joinRaw('RIGHT JOIN ( SELECT count(*) FROM "objs" ) c(total_count) ON TRUE')

    // Keyset pagination: after the last seen object come those with a later value, and
    // those with the same value and a later id. As in the order above, objects without
    // a value count as the highest.
    if (cursor) {
      const operator = descending ? '<' : '>'
      if (orderBy.field === 'id') {
        mainQuery.where('id', operator, cursor.lastSeenId)
      } else {
        const [column, name] = fullObjectSelect
          ? ['jsonb_path_query_first(data, ?)', '$.' + orderBy.field]
          : ['??', `${select!.indexOf(orderBy.field)}`]
        const field = withoutNull(column)
        const isMissing = isNil(cursor.value)
        const value = isMissing ? null : JSON.stringify(cursor.value)
        mainQuery.where((later) => {
          later
            .whereRaw(`${field} ${operator} ?::jsonb`, [name, value])
            .orWhereRaw(`(${field} is not distinct from ?::jsonb and id > ?)`, [
              name,
              value,
              cursor.lastSeenId
            ])
          if (isMissing && descending) later.orWhereRaw(`${field} is not null`, [name])
          if (!isMissing && !descending) later.orWhereRaw(`${field} is null`, [name])
        })
      }
    }

    mainQuery.limit(limit)
    // logger.debug( mainQuery.toString() )
    // Finally, execute the query
    const rows = await mainQuery
    const totalCount = rows && rows.length > 0 ? parseInt(rows[0].total_count) : 0

    // Return early
    if (totalCount === 0) return { totalCount, objects: [], cursor: null }

    // Reconstruct the object based on the provided select paths.
    // Whenever the paths return arrays, the non-array fields end up being null, so we need to reconstruct
    // them from previous rows, hence the map
    const uniqueObjs = new Map<string, Record<string, unknown>>()
    if (!fullObjectSelect) {
      rows.forEach((o, i, arr) => {
        const no = {
          id: o.id,
          createdAt: o.createdAt,
          speckleType: o.speckleType,
          totalChildrenCount: o.totalChildrenCount,
          data: {} as Record<string, unknown>
        }

        let k = 0
        for (const field of select || []) {
          const val =
            o[k++] ?? (uniqueObjs.get(o.id) as Optional<typeof no>)?.data[field] ?? null
          set(no.data, field, val)
        }

        arr[i] = no
        uniqueObjs.set(o.id, no)
      })
    }
    uniqueObjs.clear()

    const last = rows[rows.length - 1]
    const nextCursor = encodeCompositeCursor({
      value: get(last.data, orderBy.field),
      lastSeenId: last.id
    })
    return {
      totalCount,
      objects: rows,
      cursor: rows.length === limit ? nextCursor : null
    }
  }
