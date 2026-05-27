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
        // 数据文件绝对路径，与 nextjs-app 共享同一文件
        MONTHLY_STATEMENT_DATA_PATH: '/home/yusteven/data/monthly-statement.json',
      },
      error_file: './logs/pm2-error.log',
      out_file:   './logs/pm2-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      time: true,
    },
  ],
};
