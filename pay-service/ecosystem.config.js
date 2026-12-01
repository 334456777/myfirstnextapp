module.exports = {
  apps: [
    {
      name: 'pay-service',
      script: 'server.js',
      cwd: '/home/yusteven/html/pay-service',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      watch: false,
      max_memory_restart: '128M',
      env: {
        NODE_ENV: 'production',
        PORT: 3003,
        MONTHLY_STATEMENT_DATA_PATH: '/home/yusteven/html/pay-service/data/monthly-statement.json',
        // Cloudflare Access（源站校验 JWT）。AUD 不是机密，未登录访问时登录跳转 URL 里就有
        ACCESS_TEAM_DOMAIN: 'fftty.cloudflareaccess.com',
        ACCESS_AUD: 'd2db3e1f6bcf30b3d0f68fab2f83cceac3e7da44912842981f7dc47e25c64f4c',
      },
      error_file: './logs/pm2-error.log',
      out_file:   './logs/pm2-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      time: true,
    },
  ],
};
