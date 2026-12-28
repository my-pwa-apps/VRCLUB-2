import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PLAYWRIGHT_PORT) || 4173;

export default defineConfig({
    testDir: './test/e2e',
    outputDir: 'test-results',
    timeout: 300_000,
    expect: { timeout: 15_000 },
    // One worker (software rendering needs the whole machine); this only lets --shard split by test
    // instead of by whole file, which left some shards three times as long as others.
    fullyParallel: true,
    workers: 1,
    retries: process.env.CI ? 1 : 0,
    maxFailures: process.env.CI ? 10 : 0,
    // A frame-timing report to compare on real hardware: minutes of runtime, almost nothing to fail on.
    testIgnore: process.env.CI ? '**/perf-scenarios.spec.mjs' : [],
    reporter: process.env.CI ? [['line'], ['html', { open: 'never' }]] : 'line',
    use: {
        ...devices['Desktop Chrome'],
        baseURL: `http://localhost:${port}`,
        headless: true,
        trace: 'on-first-retry',
        screenshot: 'only-on-failure',
        video: 'on-first-retry',
        launchOptions: {
            args: ['--enable-webgl', '--ignore-gpu-blocklist', '--use-angle=swiftshader']
        }
    },
    webServer: {
        command: 'npm run start:prod',
        url: `http://127.0.0.1:${port}`,
        env: { PORT: String(port), HOST: '127.0.0.1' },
        reuseExistingServer: !process.env.CI,
        timeout: 120_000
    }
});