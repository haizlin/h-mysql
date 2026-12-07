// 数据库相关的配置文件
export interface conf {
    host: string,
    port: number,
    user: string,
    password: string,
    database: string,
    
    connectTimeout?: number, // 连接超时(ms)
    waitForConnections?: boolean, //是否等待链接  
    connectionLimit?: number, // 连接池数
    queueLimit?: number,  // 排队限制 
    
    isDebug?: boolean,
    isPool?: boolean,
    defaultSqlPre?: string,
    sqlGuard?: boolean, // SQL 注入防护开关（默认开启）：拦截堆叠语句与 SLEEP/BENCHMARK 等危险语法
}

export interface sqlObj {
    queryType?: string,
    table?: string,
    where?: string | object,
    field?: string,
    alias?: string,
    data?: string | object,
    order?: string,
    limit?: string,
    page?: string,
    group?: string,
    having?: string,
    union?: string,
    distinct?: string,
    lock?: string,
    comment?: string,
    count?: string,
    max?: string,
    min?: string,
    avg?: string,
    sum?: string,
    join?: Object,

    select?: string,
    update?: string,
    insert?: string,
    delete?: string,
    query?: string,

    sqlStr?: string,

    // 扩展：query() 调用时如果传了 values 数组，启用 ? 占位符模式
    usePlaceholder?: boolean,
    values?: any[]
}

export interface tempObj extends sqlObj{}
