import fs from 'node:fs';

/**
 * AI 服务的统一地址入口。
 *
 * 优先级：环境变量 AI_SERVER_URL > 本地配置文件里的 url > 运行环境默认值。
 * 容器内默认走 host.docker.internal（AI 服务跑在宿主机），
 * 直接在宿主机跑 Hydro 时默认走 127.0.0.1，避免地址随启动方式变化。
 */
export function aiServerUrl(fileUrl = ''): string {
    const configured = process.env.AI_SERVER_URL || fileUrl;
    if (configured) return configured.replace(/\/$/, '');
    return fs.existsSync('/.dockerenv') ? 'http://host.docker.internal:8090' : 'http://127.0.0.1:8090';
}
