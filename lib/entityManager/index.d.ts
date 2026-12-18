import { Connection, ConnectionOptions, EntityTarget, ObjectLiteral } from 'typeorm';
import { CountResult, CreateManyResult, CreateResult, Filters, PaginationSettings, ReadResult, UpdateResult } from '../interfaces/interfaces';
declare class EntityManager {
    connection: Connection | null;
    constructor();
    checkConnection: () => void;
    init: (ormConfig: ConnectionOptions) => Promise<void>;
    dispose: () => Promise<void>;
    read: <T extends ObjectLiteral>(entityClass: EntityTarget<T>, pagination?: PaginationSettings, filters?: Filters, useAutoCount?: boolean) => Promise<ReadResult<T>>;
    count: <T extends ObjectLiteral>(entityClass: EntityTarget<T>, filters?: Filters) => Promise<CountResult>;
    create: <T extends ObjectLiteral>(entityClass: EntityTarget<T>, entity: any, useAutoCount?: boolean) => Promise<CreateResult<T>>;
    /**
     * Insert entity including explicit PrimaryGeneratedColumn id.
     * Uses a metadata-driven SQL INSERT so drivers do not drop generated PKs.
     */
    rawCreate: <T extends ObjectLiteral>(entityClass: EntityTarget<T>, entity: any, useAutoCount?: boolean) => Promise<CreateResult<T>>;
    /**
     * Sync Postgres sequence for a primary generated column (default: id)
     * to at least MAX(column), or to an explicit value when provided.
     */
    setVal: <T extends ObjectLiteral>(entityClass: EntityTarget<T>, value?: number, columnName?: string) => Promise<{
        sequenceName: string;
        value: number;
        isCalled: boolean;
    }>;
    createEntities: <T extends ObjectLiteral>(entityClass: EntityTarget<T>, entities: Array<any>, useAutoCount?: boolean) => Promise<CreateManyResult<T>>;
    deleteEntities: <T extends ObjectLiteral>(entityClass: EntityTarget<T>, entities?: T[], useAutoCount?: boolean) => Promise<CountResult>;
    updateEntity: <T extends ObjectLiteral>(entityClass: EntityTarget<T>, entity: any) => Promise<UpdateResult<T>>;
    getRepository: <T extends ObjectLiteral>(entityClass: EntityTarget<T>) => Promise<import("typeorm").Repository<T> | undefined>;
}
declare const entityManager: EntityManager;
export default entityManager;
export { EntityManager };
