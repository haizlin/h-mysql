import { conf, sqlObj, tempObj } from './type/interface';
const mysql = require('mysql2');

export default class Core {
    connection: any = null;
    config: conf;
    sqlObj: sqlObj = {};
    tempObj: tempObj = {};

    constructor(config: conf) {
        this.config = config;
        this.connect()
    }

    /**
     * 数据库连接
     */
    connect() {
        // 分离自定义配置，只把 mysql2 认识的连接配置传给 createPool/createConnection
        const { isPool, isDebug, defaultSqlPre, sqlGuard, ...dbConfig } = this.config;

        if (isPool) {
            this.connection = mysql.createPool(dbConfig);

            this.poolEvent();
        } else {
            this.connection = mysql.createConnection(dbConfig);
        }
    }

    poolEvent() {
        // this.connection.on('acquire', function (connection) {
        //     console.log('Connection %d acquired', connection.threadId);
        // });

        // this.connection.on('release', function (connection) {
        //     console.log('Connection %d released', connection.threadId);
        // });

        // this.connection.on('enqueue', function () {
        //     console.log('Waiting for available connection slot');
        // });

        // this.connection.on('connection', function (connection) {
        //     connection.query('SET SESSION auto_increment_increment=1')
        // });
    }

    async execSql(ctx: any, isDebug = false) {

        let _this = this;
        let sqlstring: string = '';
        let values: any[] | undefined = undefined;
        let isSingle = this.sqlObj.queryType === 'find'; // 是否是单条
        let isCount = this.sqlObj.field && this.sqlObj.field.toUpperCase().indexOf('COUNT(') > -1 && this.sqlObj.queryType === 'find';  // 是否为count

        if (this instanceof Core) {
            sqlstring = this.sqlObj.sqlStr;
            if (this.sqlObj.usePlaceholder && Array.isArray(this.sqlObj.values)) {
                values = this.sqlObj.values;
            }
        }

        if (isDebug) {
            return { error: 0, result: this.tempObj };
        }

        // ========== 安全审计：占位符与 values 一致性 ==========
        // 目的：杜绝 "SQL 里有 ? 但 values 缺失" 这种导致 mysql2 抛 named-placeholders 错误的崩溃。
        if (typeof sqlstring === 'string' && sqlstring.length > 0) {
            // 在字符串字面量（'...' 或 "..."）外面的 ? 数量
            let placeholderCount = this._countPlaceholders(sqlstring);
            if (placeholderCount > 0) {
                if (!values || values.length === 0) {
                    // 拼成可读错误信息，抛错而不是静默崩溃
                    let err = new Error(
                        '[h-mysql] SQL 包含 ' + placeholderCount + ' 个 ? 占位符，但没有提供 values 参数。\n' +
                        '请使用 query(sql, [values]) 形式，或将占位符值用 mysql.escape() 内联。\n' +
                        'SQL: ' + sqlstring
                    );
                    throw err;
                }
                if (values.length !== placeholderCount) {
                    let err = new Error(
                        '[h-mysql] SQL 中 ? 占位符个数(' + placeholderCount + ') 与 values 长度(' + values.length + ') 不匹配。\n' +
                        'SQL: ' + sqlstring
                    );
                    throw err;
                }
            }
            // 警告：命名占位符 (:name) 在 h-mysql 中不支持（链式所有数据都内联为字符串字面量）
            // 如果 SQL 中出现 :xxx 模式且不在字符串字面量内，阻断警告
            if (this._containsNamedPlaceholder(sqlstring)) {
                let err = new Error(
                    '[h-mysql] 不支持命名占位符 (:name) 语法。h-mysql 的设计是所有值通过 mysql.escape() 内联或 ? 占位符处理。\n' +
                    '如有 JSON 字符串含 :xxx 误识别，请改用 mysql.escape() 转义后再拼接。\n' +
                    'SQL: ' + sqlstring
                );
                throw err;
            }
            // ========== SQL 注入防护（框架层兜底防线） ==========
            this._checkSqlGuard(sqlstring);
        }

        this.sqlObj = {};

        return new Promise((resolve, reject) => {
            if (!_this.connection) {
                reject('请先初始化mysql');
                return false;
            }

            let pre_time = new Date().getTime();
            _this.connection.getConnection((err, connection) => {
                if (err) {
                    console.log('mysql error:', err);
                    reject(err);  // 修复：连接错误统一 reject，而不是 resolve(err)
                    return;
                }

                let connect_time = new Date().getTime();
                // 修复：传入 values 以支持 ? 占位符
                let queryCallback = (error: any, result: any, fields: any) => {
                    // _this.connection.releaseConnection(connection); // 释放连接
                    connection.release();
                    // connection.releaseConnection(); // 释放连接

                    let post_time = new Date().getTime();
                    let duration_1 = connect_time - pre_time; // 连接时间
                    let duration_2 = post_time - connect_time; // 查询时间
                    let duration_3 = post_time - pre_time; // 总时间

                    // console.log(formatDate('YYYY-mm-dd HH:MM:SS', new Date()) + ' | ' + `${duration_1}ms-${duration_2}ms-${duration_3}ms` + ' | ', sqlstring);

                    // 累加数据库性能统计
                    if (ctx && ctx.perfStats) {
                        ctx.perfStats.dbQueries += 1;
                        ctx.perfStats.dbDuration += duration_3;
                    }

                    let logInfo = {
                        type: '[SQL Exec]',
                        traceId: (ctx && ctx.traceId) ? ctx.traceId : '',
                        '@timestamp': new Date().toISOString(),
                        connectMs: duration_1,
                        queryMs: duration_2,
                        totalMs: duration_3,
                        sql: sqlstring.trim(),
                        values: values ? '[' + values.length + ' params]' : undefined
                    };
                    console.log(JSON.stringify(logInfo));

                    if (error) {
                        reject(error);
                    } else {
                        let r: any;
                        let err: any = error === null ? 0 : error;

                        if (isSingle) {
                            r = result.length > 0 ? result[0] : {};
                        } else {
                            r = result;
                        }

                        if (isCount) {
                            r = result[0] && result[0]['total'] || 0;
                        }

                        resolve({ error: err, result: r });
                    }

                    // connection.destroy();

                    // connection.destroy();
                    // if (!_this.config.isPool && !type) _this.connection.end();
                };
                if (values && values.length > 0) {
                    connection.query(sqlstring, values, queryCallback);
                } else {
                    connection.query(sqlstring, queryCallback);
                }
            });
        })
    }

    /**
     * 统计 SQL 中 ? 占位符数量（排除字符串字面量内部的 ?）
     */
    _countPlaceholders(sql: string): number {
        let count = 0;
        let len = sql.length;
        let i = 0;
        let inSingleQuote = false;
        let inDoubleQuote = false;
        let inBacktick = false;
        let prevChar = '';
        while (i < len) {
            let ch = sql[i];
            if (ch === '\\' && (inSingleQuote || inDoubleQuote)) {
                i += 2;
                continue;
            }
            if (!inDoubleQuote && !inBacktick && ch === "'") {
                inSingleQuote = !inSingleQuote;
            } else if (!inSingleQuote && !inBacktick && ch === '"') {
                inDoubleQuote = !inDoubleQuote;
            } else if (!inSingleQuote && !inDoubleQuote && ch === '`') {
                inBacktick = !inBacktick;
            } else if (!inSingleQuote && !inDoubleQuote && !inBacktick && ch === '?') {
                count++;
            }
            prevChar = ch;
            i++;
        }
        return count;
    }

    /**
     * 检测 SQL 中是否含有命名占位符 :xxx 模式（排除字符串字面量内部）
     * 命名占位符是 mysql2 的 named-placeholders 插件语义，不是 h-mysql 的设计
     */
    _containsNamedPlaceholder(sql: string): boolean {
        let len = sql.length;
        let i = 0;
        let inSingleQuote = false;
        let inDoubleQuote = false;
        let inBacktick = false;
        while (i < len) {
            let ch = sql[i];
            if (ch === '\\' && (inSingleQuote || inDoubleQuote)) {
                i += 2;
                continue;
            }
            if (!inDoubleQuote && !inBacktick && ch === "'") {
                inSingleQuote = !inSingleQuote;
            } else if (!inSingleQuote && !inBacktick && ch === '"') {
                inDoubleQuote = !inDoubleQuote;
            } else if (!inSingleQuote && !inDoubleQuote && ch === '`') {
                inBacktick = !inBacktick;
            } else if (!inSingleQuote && !inDoubleQuote && !inBacktick && ch === ':') {
                // 检查是否后面跟着字母/下划线（命名占位符特征）
                let next = sql[i + 1];
                if (next && /[a-zA-Z_]/.test(next)) {
                    return true;
                }
            }
            i++;
        }
        return false;
    }

    /**
     * SQL 注入防护（框架层兜底防线）
     * 背景：业务层存在 `LIKE '%${keyword}%'` 这类字符串拼接 SQL 的写法，用户输入可逃逸出字符串字面量注入恶意 SQL。
     * 原理：先剥离字符串字面量与注释，得到 SQL 的"结构视图"，再对结构做两类检测：
     *   1) 堆叠语句：结构视图中出现分号分隔的多条语句（驱动默认单语句执行，堆叠语句必为注入尝试）
     *   2) 危险函数/语法出现在结构中：SLEEP(、BENCHMARK(、LOAD_FILE(、GET_LOCK(、INTO OUTFILE/DUMPFILE、OR 1=1 恒真式
     * 说明：
     *   - 字符串字面量内部的这些词（如用户搜索关键词本身含 "sleep"、"1=1"）不会进入结构视图，不会误报；
     *   - UNION 查询不在拦截范围（业务存在合法 UNION ALL 表级拼接，如 monitor 模块）；
     *     联合注入的前置条件是逃逸字符串字面量，该向量已由 ORM 全值转义与业务层 tools.escape 根治；
     *   - information_schema 结构级探测已拦截（字符串字面量内的该词不受影响）；
     *   - 版本注释（斜杠星感叹号开头）中的内容 MySQL 会执行，因此保留在结构视图中参与检测，防止攻击者借版本注释隐藏 payload；
     *   - 本防护是兜底而非根治，根治仍需业务层使用 ? 占位符（query(sql, values)）或 mysql.escape() 转义。
     * 可通过配置 sqlGuard: false 关闭。
     */
    _checkSqlGuard(sql: string) {
        if (this.config.sqlGuard === false) return;
        if (typeof sql !== 'string' || sql.length === 0) return;

        let structure = this._extractSqlStructure(sql);

        // 1) 堆叠语句检测：去掉末尾收尾分号后，结构中不允许再出现分号
        let body = structure.trim();
        if (body.endsWith(';')) {
            body = body.slice(0, -1);
        }
        if (body.indexOf(';') > -1) {
            this._throwSqlGuardError('检测到堆叠语句（一次请求只允许执行一条 SQL）', sql);
        }

        // 2) 危险函数/语法检测（大小写不敏感，仅在结构视图中匹配）
        //    覆盖注入分类图六大通道：时间盲注、报错注入、带外/文件操作、堆叠、系统库探测、布尔盲注恒真式
        let dangerRules: Array<{ name: string, pattern: RegExp }> = [
            // 时间盲注（页面无差异靠延迟推断，MySQL 8.0 下 SLEEP/BENCHMARK 依然有效）
            { name: 'SLEEP() 时间盲注函数', pattern: /\bSLEEP\s*\(/i },
            { name: 'BENCHMARK() 时间盲注函数', pattern: /\bBENCHMARK\s*\(/i },
            // 报错注入（updatexml/extractvalue 的 XPATH 报错与 floor(rand()) 主键冲突报错在 MySQL 8.0 依然可用，
            // 是无回显场景拿数据的核心载荷；业务运行时零使用，可安全拦截）
            { name: 'UPDATEXML() 报错注入函数', pattern: /\bUPDATEXML\s*\(/i },
            { name: 'EXTRACTVALUE() 报错注入函数', pattern: /\bEXTRACTVALUE\s*\(/i },
            { name: 'FLOOR(RAND()) 主键冲突报错注入', pattern: /\bFLOOR\s*\(\s*RAND\s*\(/i },
            // 带外/文件操作
            { name: 'LOAD_FILE() 文件读取函数', pattern: /\bLOAD_FILE\s*\(/i },
            { name: 'LOAD DATA 文件导入语法', pattern: /\bLOAD\s+DATA\b/i },
            { name: 'INTO OUTFILE/DUMPFILE 文件写入语法', pattern: /\bINTO\s+(OUTFILE|DUMPFILE)\b/i },
            // 锁挂起与库表结构探测
            { name: 'GET_LOCK() 锁函数', pattern: /\bGET_LOCK\s*\(/i },
            { name: 'information_schema 系统库探测（联合注入取表结构的必经通道，业务运行时零使用）', pattern: /\binformation_schema\b/i },
            // 布尔盲注恒真式（业务拼接起点只有 WHERE 1=1 形态，AND/OR 1=1 均无合法使用）
            { name: 'OR 1=1 恒真式注入', pattern: /\bOR\s+1\s*=\s*1\b/i },
            { name: 'AND 1=1 恒真式注入', pattern: /\bAND\s+1\s*=\s*1\b/i }
        ];
        for (let rule of dangerRules) {
            if (rule.pattern.test(structure)) {
                this._throwSqlGuardError('检测到危险语法：' + rule.name, sql);
            }
        }
    }

    /**
     * 抛出 SQL 防护拦截错误，并输出结构化日志（与 [SQL Exec] 日志格式一致，便于采集与告警）
     */
    _throwSqlGuardError(reason: string, sql: string): never {
        console.log(JSON.stringify({
            type: '[SQL Guard]',
            action: 'block',
            '@timestamp': new Date().toISOString(),
            reason: reason,
            sql: sql.trim()
        }));
        throw new Error('[h-mysql] SQL 注入防护拦截：' + reason + '。\nSQL: ' + sql);
    }

    /**
     * 剥离字符串字面量与注释，返回 SQL 的"结构视图"
     * - '...' / "..." / `...` 整体替换为 ? 占位符（保持词法边界），内部内容不进入结构视图
     * - # 注释、-- 注释（MySQL 要求 -- 后跟空白）剥离到行尾
     * - 常规块注释剥离；版本注释（斜杠星感叹号开头）会被 MySQL 执行，其中内容保留参与检测
     * - MySQL 字符串转义（\' 与 '' 双写引号）已正确处理
     */
    _extractSqlStructure(sql: string): string {
        let result = '';
        let len = sql.length;
        let i = 0;
        while (i < len) {
            let ch = sql[i];

            // 字符串字面量 / 反引号标识符：整体剥离
            if (ch === "'" || ch === '"' || ch === '`') {
                let quote = ch;
                i++;
                while (i < len) {
                    // 反斜杠转义（反引号内不生效）
                    if (sql[i] === '\\' && quote !== '`') {
                        i += 2;
                        continue;
                    }
                    // 双写引号转义（'' 或 ""），反引号内不生效
                    if (sql[i] === quote && quote !== '`' && sql[i + 1] === quote) {
                        i += 2;
                        continue;
                    }
                    if (sql[i] === quote) {
                        break;
                    }
                    i++;
                }
                i++; // 跳过闭合引号（若 SQL 语法本身不闭合，扫描到串尾自然结束）
                result += '?';
                continue;
            }

            // 行注释：# 或 -- （-- 后必须跟空白/行尾，符合 MySQL 语法）
            if (ch === '#') {
                while (i < len && sql[i] !== '\n') i++;
                continue;
            }
            if (ch === '-' && sql[i + 1] === '-') {
                let next = sql[i + 2];
                if (next === undefined || next === ' ' || next === '\t' || next === '\n' || next === '\r') {
                    while (i < len && sql[i] !== '\n') i++;
                    continue;
                }
            }

            // 块注释：常规注释剥离；/*! 版本注释会被 MySQL 执行，内容保留在结构视图中
            if (ch === '/' && sql[i + 1] === '*') {
                let isVersionComment = sql[i + 2] === '!';
                i += 2;
                while (i < len && !(sql[i] === '*' && sql[i + 1] === '/')) {
                    if (isVersionComment) {
                        result += sql[i];
                    }
                    i++;
                }
                i += 2; // 跳过 */
                // 关键：剥离注释后必须补一个空格。MySQL 中块注释等价于分词边界（如 OR/**/SLEEP(5) 是合法 SQL），
                // 若直接拼接会变成 ORSLEEP 一个词，攻击载荷将绕过词边界检测（\bSLEEP 等）
                result += ' ';
                continue;
            }

            result += ch;
            i++;
        }
        return result;
    }

    /**
     * 事务执行（按参数类型分流）
     * - 传入回调函数（推荐用法）：在连接池的专用连接上执行，beginTransaction/commit/rollback 自动管理，
     *   回调收到 promise 风格的 tQuery(sql, values)，任一语句抛错自动回滚，回调返回值作为事务结果
     * - 传入 SQL 语句数组（旧用法，兼容保留）：注意池模式下每条语句可能落在不同连接，事务不保证同一会话，不推荐
     * @example
     *   // 推荐用法：多条语句在同一专用连接上原子执行
     *   const result = await mysql.transaction(async (t) => {
     *       await t.query('UPDATE a SET x=? WHERE id=?', [1, 10]);
     *       await t.query('INSERT INTO b(name) VALUES(?)', ['test']);
     *       return { ok: 1 };
     *   });
     *   // 旧用法（兼容保留，不推荐）
     *   await mysql.transaction(['UPDATE a SET x=1', 'UPDATE b SET y=2']);
     */
    async transaction(arg: any = null) {
        if (typeof arg === 'function') {
            return this.transactByConnection(arg);
        }
        return this.transactionBySqlArr(arg);
    }

    /**
     * 在连接池的专用连接上执行事务（连接持有期间所有语句处于同一会话）
     * 池模式取专用连接执行完毕后归还；非池模式直接用唯一连接（单连接天然同会话）
     * @param handler 回调 (tQuery, connection) => Promise，tQuery(sql, values) 返回 promise，抛错自动回滚
     */
    transactByConnection(handler: Function) {
        let _this = this;

        // 事务节点日志：便于排查连接获取/事务开启/回滚阶段的失败（这些阶段无 SQL 执行日志）
        const transLog = (stage: string, extra: any = {}) => {
            console.log(JSON.stringify(Object.assign({
                type: '[SQL Trans]',
                stage: stage,
                '@timestamp': new Date().toISOString()
            }, extra)));
        };

        return new Promise((resolve, reject) => {
            if (!_this.connection) {
                reject(new Error('请先初始化mysql'));
                return;
            }

            const getConn = (cb: Function) => {
                if (_this.config.isPool) {
                    _this.connection.getConnection((err: any, conn: any) => cb(err, conn));
                } else {
                    cb(null, _this.connection);
                }
            };

            getConn((err: any, connection: any) => {
                if (err) {
                    transLog('获取连接失败', { error: String((err && err.message) || err) });
                    reject(err);
                    return;
                }

                let released = false;
                const releaseConn = () => {
                    if (released || !_this.config.isPool) return;
                    released = true;
                    try { connection.release(); } catch (e) { /* 忽略释放异常 */ }
                };

                // 事务内查询：支持 ? 占位符 + values，返回 promise
                // 兼容两种用法：await t(sql, values) 直接调用，或 await t.query(sql, values) 对象风格
                const tQuery: any = (sql: string, values?: any[]) => new Promise((res, rej) => {
                    // SQL 注入防护：与 execSql 主路径同一套拦截规则
                    _this._checkSqlGuard(String(sql || ''));
                    let preTime = new Date().getTime();
                    const queryCallback = (qErr: any, result: any) => {
                        console.log(JSON.stringify({
                            type: '[SQL Trans]',
                            stage: 'query',
                            '@timestamp': new Date().toISOString(),
                            queryMs: new Date().getTime() - preTime,
                            sql: String(sql || '').trim(),
                            values: values ? '[' + values.length + ' params]' : undefined,
                            error: qErr ? String((qErr && qErr.message) || qErr) : undefined
                        }));
                        if (qErr) {
                            rej(qErr);
                        } else {
                            res(result);
                        }
                    };
                    if (values && values.length > 0) {
                        connection.query(sql, values, queryCallback);
                    } else {
                        connection.query(sql, queryCallback);
                    }
                });
                // 函数对象挂载自身为 query 属性，兼容 t.query(sql, values) 对象风格调用
                tQuery.query = tQuery;

                connection.beginTransaction((txErr: any) => {
                    if (txErr) {
                        transLog('开启事务失败', { error: String((txErr && txErr.message) || txErr) });
                        releaseConn();
                        reject(txErr);
                        return;
                    }
                    (async () => {
                        try {
                            const result = await handler(tQuery, connection);
                            connection.commit((cErr: any) => {
                                releaseConn();
                                if (cErr) {
                                    transLog('提交事务失败', { error: String((cErr && cErr.message) || cErr) });
                                    reject(cErr);
                                } else {
                                    transLog('事务已提交');
                                    resolve(result);
                                }
                            });
                        } catch (e) {
                            transLog('执行失败并回滚', { error: String((e && e.message) || e), stack: (e && e.stack) ? String(e.stack).split('\n').slice(0, 3).join(' | ') : undefined });
                            connection.rollback(() => {
                                releaseConn();
                                reject(e);
                            });
                        }
                    })();
                });
            });
        });
    }

    async transactionBySqlArr(sqlstringArr: any[] = []) {
        let _this = this;

        return new Promise(async function (resolve, reject) {
            if (!_this.connection) {
                reject('请先初始化mysql');
                return false;
            }
            if (!sqlstringArr || !sqlstringArr.length) {
                reject('The parameter is empty.');
                return false;
            }
            await _this.execSql('start transaction;', true)
            let resuarr = []
            for (let i = 0, len = sqlstringArr.length; i < len; i++) {
                try {
                    let result = await _this.execSql(sqlstringArr[i], true)
                    resuarr.push(result)
                } catch (err) {
                    await _this.execSql('rollback;', true)
                    if (!_this.config.isPool) _this.connection.end()
                    reject(err)
                    return
                }
            }
            if (resuarr.length == sqlstringArr.length) {
                await _this.execSql('commit;', true)
                if (!_this.config.isPool) _this.connection.end()
                resolve(resuarr)
            } else {
                await _this.execSql('rollback;', true)
                if (!_this.config.isPool) _this.connection.end()
                reject(resuarr)
            }
        })
    }

}