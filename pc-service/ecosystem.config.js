module.exports = {
  apps: [
    {
      name: 'pc-service',
      script: 'server.js',
      cwd: '/home/yusteven/html/pc-service',
      instances: 1,            // 必须单实例：按键互斥、幂等表、状态缓存都在进程内存里
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '128M',
      kill_timeout: 30000,     // 重启时等进行中的按键做完（server.js 最多等 25 秒）
      env: {
        NODE_ENV: 'production',
        PORT: 3004,
        HOST: '127.0.0.1',
        PCPOWER_BIN: '/usr/local/bin/pcpower',
        ACCESS_TEAM_DOMAIN: 'fftty.cloudflareaccess.com',
        PUBLIC_ORIGIN: 'https://pc.yusteven.com',
        HISTORY_PATH: '/home/yusteven/html/pc-service/data/history.json',
        // ACCESS_AUD、ALLOWED_EMAILS 放在同目录 .env（不入库），见 .env.example
      },
      error_file: './logs/pm2-error.log',
      out_file: './logs/pm2-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      time: true,
    },
  ],
};
