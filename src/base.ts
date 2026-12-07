import { getWhereToString, formatJoin, isType } from './uitl.js'
import { conf, sqlObj } from './type/interface';
const mysql = require('mysql2');

export default class Base {
    config: conf;
    sqlObj: sqlObj = {};
    pageNum: number = 1;
    pageSize: number = 50;

    constructor(config: conf) {
        this.config = config;
    }

    /**
     * 要查询的表
     * @param tableName 
     */
    table(tableName: string) {
        if (!tableName) {
            throw new Error('无效的表名!');
        }

        if (this.config.defaultSqlPre) {
            tableName = this.config.defaultSqlPre + tableName;
        }

        if (tableName) this.sqlObj.table = tableName
        return this;
    }

    /**
     * 表的别名
     * @param tableAlias 
     */
    alias(tableAlias: string) {
        if (tableAlias) {
            this.sqlObj.alias = tableAlias
        } else {
            throw new Error('请输入有效的别名')
        }

        return this;
    }

    /**
     * 字段
     * @param opt
     * field('id, name as n,age')  | field(['id','name as n','i. age'])
     */
    field(opt: string | any[]) {
        if (typeof (opt) === 'object') {
            opt = opt.join(',')
        }
        this.sqlObj.field = opt
        return this;
    }

    /**
     * 查询条件
     * @param str
     * 
     */
    where(opt: string | any[] | object) {
        let result: string = ''

        if (typeof (opt) === 'string') {
            result = mysql.escape(opt)
        } else {
            result = getWhereToString(opt)
        }
        if (result) this.sqlObj.where = result
        return this;
    }

    /**
     * 设置数据,用在update和insert
     * @param data 
     */
    data(data: string | object | any[]) {
        let newData: any

        if (typeof (data) === 'string') {
            let arr = data.split('&')
            arr.forEach(item => {
                let itemArr = item.split('=')
                newData[itemArr[0]] = mysql.escape(itemArr[1])
            })
        } else if (isType(data, 'object')) {
            newData = {};
            for (let i in data) {
                newData[i] = mysql.escape(data[i]);
            }
        } else if (isType(data, 'array')) {
            newData = [];
            for (let i = 0; i < data.length; i++) {
                for (let j in data[i]) {
                    newData[i] = newData[i] ? newData[i] : {};
                    newData[i][j] = mysql.escape(data[i][j]);
                }
            }
        }
        this.sqlObj.data = newData
        return this
    }

    /**
     * 结构性语法位（ORDER BY / GROUP BY / HAVING 等无法使用值转义防护的位置）安全校验
     * 仅允许标识符、别名、方向词与比较运算符；拒绝引号、括号、分号、注释等可逃逸字符
     * @param value 待校验的表达式
     * @param pattern 白名单正则
     * @param method 调用方法名（用于错误提示定位）
     */
    _checkExpressionWhitelist(value: string, pattern: RegExp, method: string) {
        if (!pattern.test(value)) {
            throw new Error('[h-mysql] ' + method + ' 参数包含非法字符，仅允许字段名/别名/asc/desc/比较符等简单表达式!');
        }
    }

    /**
     * LIMIT 位参数数值化：兼容数字与数字字符串，非数值直接抛错，杜绝拼接注入
     */
    _normalizeLimitNumber(value: any, method: string): number {
        let num = Math.floor(Number(value));
        if (!Number.isFinite(num) || num < 0) {
            throw new Error('[h-mysql] ' + method + ' 的参数必须为非负整数!');
        }
        return num;
    }

    /**
     * order排序
     * order(['id','number asc'])  | order('id desc')
     * @param opt 
     */
    order(opt: string | any[]) {
        let orderby: string = 'ORDER BY'

        if (typeof (opt) === 'object') {
            opt = opt.join(',') 
        }

        if (opt === '' || opt.length === 0 || opt === undefined) {
            this.sqlObj.order = '';
        } else {
            // ORDER BY 属结构性语法位（数字型注入经典入口），白名单校验：
            // 覆盖业务合法形态（`rank` asc、m.start_time desc、order_id = 0, order_id asc 等）
            this._checkExpressionWhitelist(String(opt), /^[a-zA-Z0-9_.,\s`+=<>]+$/, 'order()');
            this.sqlObj.order = `${orderby} ${opt}`
        }

        return this
    }

    /**
     * limit
     * @param 不定参数 
     * limit(10)  | limit(10,20)  | limit([10,20])
     */
    limit(...args: any[]) {
        // 兼容历史数组传参：limit([10,20]) 等价 limit(10,20)
        if (args.length === 1 && Array.isArray(args[0])) {
            args = args[0];
        }
        if (args.length > 2) {
            throw new Error('limit()的参数为不能大于两个!');
        } else {
            // LIMIT 属结构性语法位，参数强制数值化（兼容数字字符串），非数值直接抛错
            let nums = args.map(v => this._normalizeLimitNumber(v, 'limit()'));
            this.sqlObj.limit = `LIMIT ${nums.join(',')}`
        }

        return this
    }

    /**
     * 分页
     * @param 不定参数 
     * page(2,10)
     * 第一个参数：第几页；第二个参数：每页条数
     */
    page(...args: number[]) {
        if (args.length === 2) {
            let [begin, end]: number[] = args;
            begin = begin || this.pageNum;
            end = end || this.pageSize;

            // 分页参数强制数值化（兼容数字字符串），非数值直接抛错
            begin = this._normalizeLimitNumber(begin, 'page()');
            end = this._normalizeLimitNumber(end, 'page()');
            if (begin < 1 || end < 1) {
                throw new Error('page()的参数为两个正整数!');
            }

            begin = (begin - 1) * end;

            this.sqlObj.limit = `LIMIT ${begin}, ${end}`
        } else {
            throw new Error('page()的参数为两个整型数字!');
        }
        return this
    }

    join(obj: object) {
        this.sqlObj.join = formatJoin(obj, this.sqlObj.alias, this.sqlObj.table)

        return this;
    }

    /**
     * 联合
     * @param str 
     * @param type 
     * union('SELECT name FROM node_user_1') | union(['SELECT name FROM node_user_1','SELECT name FROM node_user_2'])
     */
    union(str: string | string[], type: boolean = false) {
        if (typeof (str) === 'string') {
            if (this.sqlObj.union) {
                this.sqlObj.union = `${this.sqlObj.union} (${str}) ${type ? 'UNION ALL' : 'UNION'}`
            } else {
                this.sqlObj.union = `(${str}) ${type ? 'UNION ALL' : 'UNION'} `
            }
        } else if (typeof (str) === 'object') {
            if (this.sqlObj.union) {
                this.sqlObj.union = `${this.sqlObj.union} (${str.join(type ? ') UNION ALL (' : ') UNION (')})  ${type ? 'UNION ALL' : 'UNION'} `
            } else {
                this.sqlObj.union = `(${str.join(type ? ') UNION ALL (' : ') UNION (')}) ${type ? 'UNION ALL' : 'UNION'} `
            }
        }
        return this
    }

    /**
     * 返回唯一不同的值
     * @param flag 
     * distinct(true)
     */
    distinct(field: string) {
        if (field) {
            this.sqlObj.distinct = `DISTINCT ${field}`
        }
        return this
    }

    /**
     * 锁
     * @param flag 
     * lock(true)
     */
    lock(flag: boolean) {
        if (flag) {
            this.sqlObj.lock = 'FOR UPDATE'
        }
        return this
    }

    /**
     * 用于在生成的SQL语句中添加注释内容
     * @param str 
     */
    comment(str: string) {
        if (str) {
            this.sqlObj.comment = `/* ${str} */`
        }
        return this
    }

    /**
     * 根据一个或多个列对结果集进行分组
     * @param field 
     * group('id,name')
     */
    group(field: string) {
        // GROUP BY 属结构性语法位，白名单校验（业务全部为纯标识符形态）
        if (field) {
            this._checkExpressionWhitelist(String(field), /^[a-zA-Z0-9_.,\s`+=<>]+$/, 'group()');
        }
        this.sqlObj.group = `GROUP BY ${field}`
        return this
    }

    /**
     * 筛选
     * @param field 
     * having('count(number)>3')
     */
    having(field: string) {
        // HAVING 允许聚合表达式（count(*)、比较符），但拒绝引号/分号/注释等可逃逸字符
        if (field) {
            this._checkExpressionWhitelist(String(field), /^[a-zA-Z0-9_.,\s`()+\-*%<>=!]+$/, 'having()');
        }
        this.sqlObj.having = `HAVING ${field}`
        return this
    }

    /**
     * 合计
     * @param field 
     */
    count(field: number | string = 1, alias: string = 'total') {
        this.sqlObj.count = `COUNT(${field}) AS ${alias}`
        return this
    }

    /**
     * 最大值
     * @param field 
     */
    max(field: string, alias: string = 'max') {
        if (field) {
            this.sqlObj.max = `MAX(${field}) AS ${alias}`
        }
        return this
    }

    /**
     * 最小值
     * @param field 
     */
    min(field: string, alias: string = 'min') {
        if (field) {
            this.sqlObj.min = `MIN(${field}) AS ${alias}`
        }
        return this
    }

    /**
     * 平均值
     * @param field 
     */
    avg(field: string, alias: string = 'avg') {
        if (field) {
            this.sqlObj.avg = `AVG(${field}) AS ${alias}`
        }
        return this
    }

    /**
     * 和
     * @param field 
     */
    sum(field: string, alias: string = 'sum') {
        if (field) {
            this.sqlObj.sum = `SUM(${field}) AS ${alias}`
        }
        return this
    }
}