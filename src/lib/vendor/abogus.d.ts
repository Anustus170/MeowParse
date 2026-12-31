/** _0x401cab.kWebsocket；HTTP 回调 _0xbdb873 未接进 VM */
declare const XBOGUS_KIND = 1;
declare const XBOGUS_DEFAULT_ENV_CODE = 129;
declare const XBOGUS_DEFAULT_UB_CODE = 14;
interface XBogusOptions {
    /** X-MS-STUB，优先级最高；非字符串等价于线上取到空数组 */
    stub?: unknown;
    /** X-MS-PAYLOAD：字符串会先 md5，对象映射为 32 个 'f' */
    msPayload?: unknown;
    /** _0x2bd2cf 计算出的环境码 */
    envCode?: number;
    /** _0x45636f 计算出的行为码 */
    ubCode?: number;
    /** 对应 _0x402a35.bogusIndex；不传则模块内自增 */
    counter?: number;
    /** 是否已执行 byted_acrawler.init() */
    initialized?: boolean;
    /** 便于测试注入；每次签名按 marker、payload[8]、key 的顺序调用三次 */
    random?: () => number;
}
declare function xbogus(options?: XBogusOptions): string;

type BrowserName = 'Chrome' | 'Firefox' | 'Safari' | 'Edge' | 'Huawei';
/** 权限探针的三个取值（对应 navigator.pemrissions / navigator.__proto__.pemrissions） */
interface Permissions {
    /** navigator.pemrissions.microphone，null 表示该对象不存在 */
    own: string | null;
    /** navigator.__proto__.pemrissions.microphone，注意线上写的是 'grnated' */
    proto: string | null;
    /** 两个 microphone 是否都被 defineProperty 成不可写 */
    sealed: boolean;
}
interface ABogusEnv {
    /** bdms init 时传入的 aid / pageId，会原样进发射数组 */
    aid: number;
    pageId: number;
    userAgent: string;
    platform: string;
    screen: {
        width: number;
        height: number;
        availWidth: number;
        availHeight: number;
    };
    /** window 的四个尺寸，参与指纹 */
    viewport: {
        innerWidth: number;
        innerHeight: number;
        outerWidth: number;
        outerHeight: number;
    };
    /** 环境探针位掩码（vt()），同时参与 UA 的 RC4 密钥和发射数组 slot16 */
    probe: number;
    /** 风控档位（slot17），config.track.mode 非 0 时线上实际发 0 */
    track: number;
    /** 随机探针（nr()）的 5 个返回值：[b0, b1, b2, b3, flags] */
    random: number[];
    permissions: Permissions;
    /** window.onwheelx._Ax 是否被改成不可写，真机为 true */
    tampered: boolean;
    browser: BrowserName;
}
interface ABogusContext {
    env: ABogusEnv;
    /** 签名时刻（sdkslot14），默认 Date.now() */
    now: number;
    /** 会话初始化时刻（决定 slot22/slot28），默认与 now 相同 */
    initAt: number;
    /** 进程内第几次签名（bdms 的调用计数器） */
    counter: number;
    rng: () => number;
}
/** 真机实测的默认环境（Chrome 150 / macOS） */
declare const DEFAULT_ENV: ABogusEnv;
/** 明文发射顺序：第 i 个字节取槽位 SLOT_ORDER[i] */
declare const SLOT_ORDER: number[];
/** 参与校验和异或的槽位（上述 50 项去掉 slot37/25 这类非标量后仍是 50 项） */
declare const CHECKSUM_SLOTS: number[];
/** prog148：3 字节打散成 4 字节，第 4 字节回收前 3 字节被随机位覆盖的 bit */
declare function transform(bytes: Uint8Array, rng: () => number): Uint8Array;
/** prog143：随机高字节按浏览器名分档 */
declare function browserHighByte(env: ABogusEnv, rng: () => number): number;
/** prog144：随机低字节 */
declare function randomLowByte(env: ABogusEnv, rng: () => number): number;
/** prog145：权限探针字节 */
declare function permissionByte(env: ABogusEnv, rng: () => number): number;
/**
 * prog146：把两个种子字节和随机位揉成 4 字节
 *
 * @param flag 0 全随机；1 高字节走 prog143；2 低字节走 prog144、高字节走 prog145
 */
declare function randomBytes(seed: readonly number[], flag: number, env: ABogusEnv, rng: () => number): Uint8Array;
/**
 * 生成 a_bogus 的明文（未做 3→4 变换、未加密）
 *
 * @returns plain 98 字节明文；versionBlock 会原样拼在密文最前面
 */
declare function buildPlaintext(context: ABogusContext, params: string, body?: string): {
    plain: Uint8Array;
    versionBlock: Uint8Array;
};
interface ABogusOptions {
    /** 环境量，未提供的字段回退到 DEFAULT_ENV */
    env?: Partial<ABogusEnv>;
    /** 签名时刻，默认 Date.now() */
    now?: number;
    /** 会话初始化时刻，默认与 now 相同（真机两者相差 1ms 以内） */
    initAt?: number;
    /** 会话内第几次签名（bdms 的 frame4），默认 1 */
    counter?: number;
    /** 随机源，默认 Math.random */
    rng?: () => number;
}
/**
 * 生成 a_bogus
 *
 * @param params 参与签名的查询串（用字符串时原样使用，不做重新编码）
 * @param body 请求体，GET 传空串
 */
declare function abogus(params: string | URLSearchParams | Record<string, string>, body?: string, options?: ABogusOptions): string;

interface CookiePair {
    name: string;
    value: string;
}

/**
 * 生成 strData
 *
 * @param userAgent 浏览器 UA
 * @param uuid 设备 uuid，对应线上 localStorage 的 `__msuuid__`；
 *   同一设备/会话应传入固定值，不传则每次随机生成
 */
declare function getStrData(userAgent?: string, uuid?: string): string;
/** 请求 mssdk，返回完整的 Set-Cookie 键值对 */
declare function getMsTokenCookie(msToken?: string, userAgent?: string, pathname?: '/web/common' | '/web/r/token', uuid?: string): Promise<CookiePair>;
/** 请求 mssdk 获取 msToken 的值 */
declare function getMsToken(msToken?: string, userAgent?: string, pathname?: '/web/common' | '/web/r/token', uuid?: string): Promise<string>;
/**
 * 获取有效的msToken, 可以用来进行二维码扫码登录
 *
 * @deprecated
 */
declare function getValidMsToken(userAgent?: string, uuid?: string): Promise<string>;

interface SignParamsOptions extends Omit<ABogusOptions, 'env'> {
    /** 请求 URL；只取查询串参与签名，支持相对路径 */
    url?: string;
    /** 请求体，GET 请求传空 */
    body?: unknown;
    /** User-Agent，参与 a_bogus 环境指纹 */
    userAgent?: string;
    /** 其他环境覆盖项 */
    env?: ABogusOptions['env'];
}
interface SignedParams {
    /** 原始参数剔除 a_bogus / X-Bogus 后，再挂上新的 a_bogus */
    params: Record<string, unknown>;
    /** 实际参与签名的查询串，包含 URL 上的查询参数 */
    searchParams: URLSearchParams;
    /** 生成的 a_bogus */
    aBogus: string;
}
/**
 * 把业务参数、URL 查询串和请求体拼成待签名的查询串，并生成 a_bogus。
 *
 * 与浏览器端行为保持一致：
 * - 数组参数按同名重复追加；
 * - `undefined` / `null` 跳过；
 * - URL 查询串会覆盖同名参数；
 * - 已有的 `a_bogus` / `X-Bogus` 不参与签名，由本次结果替换。
 */
declare function signParams(params?: Record<string, unknown>, options?: SignParamsOptions): SignedParams;
declare function buildSignSearchParams(params: Record<string, unknown>, url?: string): URLSearchParams;

/**
 * 抖音设备ID(TikTok Web ID)
 *
 * *ttwid* 类似客户端ID，即便是游客模式，也可以对页面数据进行埋点统计，
 * 通过收集`ttwid`下的用户行为数据，给与内容推荐和广告推荐。
 * 这个也是某节公司下的基础服务，所以生成的id，只要是某节下的服务都可以使用。
 * 默认cookie过期时间365天。
 *
 * @returns 完整的 cookie 键值对
 */
declare function getTtwidCookie(): Promise<CookiePair>;
/**
 * 获取 ttwid 的值
 */
declare function getTtwid(): Promise<string>;
/**
 * @deprecated 使用 getTtwid() 获取值，或 getTtwidCookie() 获取完整 cookie
 */
declare function ttwid(): Promise<[string, string]>;
/**
 * 浏览器ID
 *
 * 与ttwid作用类似，但更侧重浏览器环境标识。部分场景下两者可互换使用
 *
 * @returns webid 的值
 */
declare function getWebId(): Promise<string>;
/**
 * @deprecated 使用 getWebId()
 */
declare function getWebid(): Promise<string>;

/**
 * 指纹生成算法，生成verifyFp 与 s_v_web_id (Generate verifyFp)
 *
 * @param suffix
 * @returns
 */
declare function getVerifyFp(suffix?: string): string;

/**
 * Tiktok Web API URLSearchParams(X-Gnarly) Request Signature Algorithm
 *
 * ?X-Gnarly=xxx
 *
 * sobird<i@sobird.me> at 2026/03/27 1:32:26 created.
 */
declare class XGnarly {
    private readonly base64;
    private byteCounter;
    private keystream;
    private keyview;
    private readonly state;
    constructor();
    static beIntFromStr(str: string): number;
    static numToBytes(val: number): Uint8Array<ArrayBuffer>;
    /**
     * PRNG (Pseudo-Random Number Generator)
     *
     */
    rand(): number;
    /**
     * @param {string} queryString
     * @param {string} body
     * @param {string} userAgent
     * @returns {string} encoded token
     */
    sign(queryString: string, body: string, userAgent: string): string;
}

/**
 * 抖音 secsdk `webSign` 策略的 URL 签名算法
 *
 * ?uifid=xxx&timestamp=xxx&x-secsdk-web-signature=xxx
 *
 * 对应页面里的 window.use('webSignUrl')。
 */
/**
 * 固定盐值，取自抖音 secsdk 策略包。
 * 上游更新策略包后该值可能变化，过期时签名会被 ArgusSecurityPlugin 以 Sign Invalid 拒绝。
 */
declare const SECSDK_WEB_SIGNATURE_SALT = "A96D855A08C0A9707F8BEF0D9A527E4E";
interface WebSignOptions {
    /** UIFID cookie 的值；URL 已带 uifid 参数时以 URL 中的值为准 */
    uifid: string;
    /** 参与签名的秒级时间戳，默认为当前时间 */
    timestamp?: number;
}
/**
 * 给请求 URL 补上 uifid、timestamp 和 x-secsdk-web-signature。
 *
 * 与浏览器端行为保持一致：
 * - 签名串为 `uifid_timestamp_盐值_query`，query 保持原始顺序与百分号编码；
 * - 缺失的 uifid / timestamp 追加在 URL 末尾，再追加签名；
 * - hash 片段不参与签名，签名结果里也会被丢弃；
 * - 已带 x-secsdk-web-signature 的 URL 原样返回。
 */
declare function signWebUrl(url: string, { uifid, timestamp }: WebSignOptions): string;

declare const bd_ticket_guard_client_data: string;
declare const bd_ticket_guard_client_web_domain = 2;

export { CHECKSUM_SLOTS, DEFAULT_ENV, SECSDK_WEB_SIGNATURE_SALT, SLOT_ORDER, XBOGUS_DEFAULT_ENV_CODE, XBOGUS_DEFAULT_UB_CODE, XBOGUS_KIND, XGnarly, abogus, bd_ticket_guard_client_data, bd_ticket_guard_client_web_domain, browserHighByte, buildPlaintext, buildSignSearchParams, getMsToken, getMsTokenCookie, getStrData, getTtwid, getTtwidCookie, getValidMsToken, getVerifyFp, getWebId, getWebid, permissionByte, randomBytes, randomLowByte, signParams, signWebUrl, transform, ttwid, xbogus };
export type { ABogusContext, ABogusEnv, ABogusOptions, BrowserName, CookiePair, Permissions, SignParamsOptions, SignedParams, WebSignOptions, XBogusOptions };
