import { Connection, ConnectionOptions, EntityTarget, ObjectLiteral, createConnection } from 'typeorm'
import { mapFilters, FilterTypes } from './tools'
import {
    CountResult,
    CreateManyResult,
    CreateResult,
    Filters,
    PaginationSettings,
    ReadResult,
    UpdateResult
} from '../interfaces/interfaces'

const DEFAULT_PAGINATION: PaginationSettings = {
    pageSize: 10,
    pageIndex: 0
}

const DEFAULT_FILTERS: Filters = []

class EntityManager {
    connection: Connection | null

    constructor() {
        this.connection = null
    }

    checkConnection = () => {
        if (!this.connection) {
            throw 'EntityManager DB connection not established'
        }
    }

    init = async (ormConfig: ConnectionOptions) => {
        try {
            this.connection = await createConnection(ormConfig)
        } catch (error) {
            throw `EntityManager not created connection: ${error}`
        }
    }

    dispose = async () => {
        try {
            await this.connection?.close()
            console.log('EntityManager connection disposed.')
        } catch (error) {
            throw `EntityManager connection dispose failed: ${error}`
        }
    }

    read = async <T extends ObjectLiteral>(
        entityClass: EntityTarget<T>,
        pagination: PaginationSettings = DEFAULT_PAGINATION,
        filters: Filters = DEFAULT_FILTERS,
        useAutoCount: boolean = false
    ) => {
        this.checkConnection()

        const repository = this.connection?.getRepository(entityClass)
        let result: ReadResult<T> = {
            data: [],
            count: -1
        }

        const { whereObject, orderObject } = mapFilters(filters)
        const order =
            orderObject && Object.keys(orderObject).length > 0 ? orderObject : { id: 'ASC' }

        result.data = await repository!.find({
            skip: pagination.pageIndex * pagination.pageSize,
            take: pagination.pageSize,
            where: whereObject ? whereObject : undefined,
            order
        })

        if (useAutoCount) {
            result.count = await repository!.count({
                skip: pagination.pageIndex * pagination.pageSize,
                take: pagination.pageSize,
                where: whereObject ? whereObject : undefined
            })
        }

        return result
    }

    count = async <T extends ObjectLiteral>(entityClass: EntityTarget<T>, filters: Filters = DEFAULT_FILTERS) => {
        this.checkConnection()

        const repository = this.connection?.getRepository(entityClass)

        const { whereObject, orderObject } = mapFilters(filters)

        let result: CountResult = {
            count: -1
        }

        result.count = await repository!.count({
            where: whereObject ? whereObject : undefined,
            order: orderObject ? orderObject : undefined
        })

        return result
    }

    create = async <T extends ObjectLiteral>(
        entityClass: EntityTarget<T>,
        entity: any,
        useAutoCount: boolean = false
    ) => {
        this.checkConnection()

        const repository = this.connection?.getRepository(entityClass)
        let result: CreateResult<T> = {
            entity: await repository!.save(entity),
            count: useAutoCount ? await repository!.count() : -1
        }

        return result
    }

    /**
     * Insert entity including explicit PrimaryGeneratedColumn id.
     * Uses a metadata-driven SQL INSERT so drivers do not drop generated PKs.
     */
    rawCreate = async <T extends ObjectLiteral>(
        entityClass: EntityTarget<T>,
        entity: any,
        useAutoCount: boolean = false
    ) => {
        this.checkConnection()

        const connection = this.connection!
        const metadata = connection.getMetadata(entityClass)
        const escape = (name: string) => connection.driver.escape(name)

        const columns: Array<{ column: (typeof metadata.columns)[number]; value: any }> = []
        for (const column of metadata.columns) {
            if (column.isVirtual || column.isDiscriminator) {
                continue
            }

            const value = column.getEntityValue(entity)
            if (value === undefined) {
                continue
            }

            columns.push({ column, value })
        }

        if (!columns.length) {
            throw `EntityManager.rawCreate: no insertable values for ${metadata.name}`
        }

        const tableName = metadata.tablePath.split(".").map(escape).join(".")
        const columnSql = columns.map(({ column }) => escape(column.databaseName)).join(', ')
        const params = columns.map(({ column, value }) => connection.driver.preparePersistentValue(value, column))
        const placeholders = params.map((_, index) => connection.driver.createParameter(`p${index}`, index)).join(', ')

        await connection.query(
            `INSERT INTO ${tableName} (${columnSql}) VALUES (${placeholders})`,
            params
        )

        const repository = connection.getRepository(entityClass)
        const idColumn = metadata.columns.find((column) => column.isPrimary)
        const idValue = idColumn ? idColumn.getEntityValue(entity) : undefined

        let created = entity as T
        if (idValue !== undefined && idColumn) {
            const found = await repository.findOne({ where: { [idColumn.propertyName]: idValue } as any })
            if (found) {
                created = found
            }
        }

        let result: CreateResult<T> = {
            entity: created,
            count: useAutoCount ? await repository.count() : -1
        }

        return result
    }


    /**
     * Sync Postgres sequence for a primary generated column (default: id)
     * to at least MAX(column), or to an explicit value when provided.
     */
    setVal = async <T extends ObjectLiteral>(
        entityClass: EntityTarget<T>,
        value?: number,
        columnName: string = 'id'
    ) => {
        this.checkConnection()

        const connection = this.connection!
        if (connection.options.type !== 'postgres') {
            throw `EntityManager.setVal is supported only for postgres (got ${connection.options.type})`
        }

        const metadata = connection.getMetadata(entityClass)
        const column =
            metadata.columns.find((item) => item.propertyName === columnName) ||
            metadata.columns.find((item) => item.databaseName === columnName)

        if (!column) {
            throw `EntityManager.setVal: column "${columnName}" not found on ${metadata.name}`
        }

        const sequenceRows: Array<{ seq: string | null }> = await connection.query(
            `SELECT pg_get_serial_sequence($1, $2) AS seq`,
            [metadata.tableName, column.databaseName]
        )
        const sequenceName = sequenceRows?.[0]?.seq
        if (!sequenceName) {
            throw `EntityManager.setVal: no serial sequence for ${metadata.tableName}.${column.databaseName}`
        }

        let nextValue = value
        let isCalled = true
        if (nextValue === undefined) {
            const last = await this.read(entityClass, { pageIndex: 0, pageSize: 1 }, [
                { key: column.propertyName, type: FilterTypes.ORDER, value: 'DESC' }
            ])
            const row = last.data[0] as ObjectLiteral | undefined
            if (row) {
                nextValue = Number(row[column.propertyName])
                isCalled = true // next nextval() => max + 1
            } else {
                nextValue = 1
                isCalled = false // empty table: next nextval() => 1
            }
        }

        await connection.query(`SELECT setval($1::regclass, $2, $3)`, [sequenceName, nextValue, isCalled])

        return { sequenceName, value: nextValue, isCalled }
    }

    createEntities = async <T extends ObjectLiteral>(
        entityClass: EntityTarget<T>,
        entities: Array<any>,
        useAutoCount: boolean = false
    ) => {
        this.checkConnection()

        const repository = this.connection?.getRepository(entityClass)
        let result: CreateManyResult<T> = {
            entities: await repository!.save(entities),
            count: useAutoCount ? await repository!.count() : -1
        }

        return result
    }

    deleteEntities = async <T extends ObjectLiteral>(
        entityClass: EntityTarget<T>,
        entities: Array<T> = [],
        useAutoCount: boolean = false
    ) => {
        this.checkConnection()

        const repository = this.connection?.getRepository(entityClass)

        let result: CountResult = {
            count: -1
        }

        await repository!.remove(entities as any)

        if (useAutoCount) {
            result.count = await repository!.count()
        }

        return result
    }

    updateEntity = async <T extends ObjectLiteral>(entityClass: EntityTarget<T>, entity: any) => {
        this.checkConnection()

        const repository = this.connection?.getRepository(entityClass)
        const entityInDb = await repository!.findOne({ where: { id: entity.id } })

        const newEntity = {
            ...entityInDb,
            ...entity
        }

        await repository!.save(newEntity)

        let result: UpdateResult<T> = {
            data: (await repository!.findOne({ where: { id: entity.id } })) as T
        }
        return result
    }

    getRepository = async <T extends ObjectLiteral>(entityClass: EntityTarget<T>) => {
        this.checkConnection()

        const repository = await this.connection?.getRepository(entityClass)

        return repository
    }
}

const entityManager = new EntityManager()

export default entityManager
export { EntityManager }
