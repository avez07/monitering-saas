# YuktiOps: Synopsis

*Status as of 23 November 2026, branch `build/all-phases`.*

## 1. One-line summary

YuktiOps (yuktiops.com) is a simple, affordable monitoring service for servers, websites and applications. It is built for startups and small to mid-size companies that run on a VPS or shared hosting. Prices are in rupees first and dollars second.

## 2. The problem

Small teams need to know when a server, website or database goes down. The usual tools don't fit them well:

- **Enterprise tools are too expensive and too complex.** Datadog and New Relic are priced and designed for large engineering organisations.
- **Self-hosted stacks need a specialist.** Prometheus plus Grafana, or Netdata, must be set up, secured and maintained.
- **Single-purpose uptime checkers miss most of the picture.** They only see the outside of a server, not CPU, disk, containers, databases or application errors.
- **Nothing alerts you when the monitoring server itself is down.** If monitoring runs on the same infrastructure that failed, nobody gets told.

## 3. The offer

**One product with one install command and plain-language screens.** It covers four layers:

| Layer | How it works | Needs an install? |
|---|---|---|
| **Servers** | A small Go agent sends CPU, memory, disk, network, load, uptime and top processes every 30 seconds | Yes, one command |
| **Containers and services** | The same agent watches Docker containers (with live logs), nginx and Apache, MySQL, PostgreSQL, SQL Server, Redis, systemd services, processes and local ports | Same agent |
| **Websites and APIs** | YuktiOps runs the checks from its own servers: uptime, response time, keyword, API status, SSL expiry and domain expiry | No |
| **Applications** | Standard OpenTelemetry traces and logs from the customer's apps, with an explorer, service health (rate, errors, latency) and redaction | SDK settings only |

Customers can use it in two ways:

- **As their main monitoring.**
- **As an independent watchdog next to another tool.** The agent opens no ports and doesn't clash with other agents. Offline detection and website checks run on YuktiOps' side, so YuktiOps can still alert when the customer's whole stack is down.

## 4. Target customers

- Startups and small to mid-size businesses running a handful to a few dozen Linux servers or VPSs.
- Agencies and freelancers who look after client websites, including clients on **shared hosting**, where the Websites & APIs checks need no install.
- Indian businesses first. That means INR pricing, Razorpay, UPI and GST-compliant invoicing. Customers elsewhere pay in USD through Stripe.
- Teams already on Datadog, New Relic or Prometheus who want a cheap, independent second opinion.

## 5. Plans and pricing

Prices are monthly. An annual plan costs 10× the monthly price, so customers get 2 months free.

| | **Free** | **Starter** | **Pro** | **Business** |
|---|---|---|---|---|
| Price (INR) | ₹0 | ₹599 | ₹1,999 | ₹6,999 |
| Price (USD) | $0 | $9 | $29 | $99 |
| Servers included | 1 | 3 | 10 | 40 |
| Extra server (list price)¹ | none | ₹199 / $3 | ₹169 / $2.50 | ₹139 / $2 |
| Website and API checks | 5 | 25 | 100 | 500 |
| Fastest check interval | 5 min | 1 min | 1 min | 30 s |
| Team members | 1 | 3 | 10 | Unlimited (1,000) |
| Alert rules | 5 | 20 | 100 | 500 |
| Metric history | 7 days | 30 days | 90 days | 1 year |
| App telemetry (traces and logs) per month | 1 GB | 10 GB | 50 GB | 250 GB |
| Telemetry retention | 3 days | 7 days | 15 days | 30 days |
| Container logs | ✓ (uses the telemetry quota) | ✓ | ✓ | ✓ |
| **Advanced dashboard** (Grafana-style, 97 panels) | none | none | ✓ | ✓ |
| **Advanced metrics** (Prometheus-format, 30-day history) | none | none | ✓ | ✓ |

¹ Extra-server billing is not implemented yet. Plans are flat prices today, and the extra-server prices only exist in the plan data.

**Rules:**
- Docker-only hosts count against the server limit.
- Limits are enforced at the moment something is added: registering a server, adding a check, inviting a member or creating an alert rule. The error message tells the customer to upgrade.
- When an organisation reaches 80% and then 100% of its monthly telemetry volume, the owner gets an email. At 100%, new telemetry is refused until the month ends or the plan changes. Server metrics are not affected.

### Why customers upgrade

- **Free → Starter:** checks every minute instead of every 5 minutes, 30 days of history, a small team, more servers and checks.
- **Starter → Pro:** the premium **Node Exporter Full dashboard**. It has the same 97 panels as the most popular Grafana dashboard: CPU, memory, disk I/O, filesystems, network, sockets, system internals and per-container metrics. It also adds 90 days of history and 10 servers.
- **Pro → Business:** fleet scale (40 servers, 500 checks), 30-second checks, 1 year of history, an unlimited team and a larger telemetry volume.

## 6. Billing and revenue operations

- **Payment providers:** the currency decides the provider.
  - INR goes through **Razorpay**: cards, UPI and GST.
  - USD goes through **Stripe**: cards and the customer portal.
- **GST:** the company's GSTIN and state decide whether invoices show CGST + SGST (same state) or IGST. Customers can add their own GSTIN. Razorpay plan amounts include the 18% GST.
- **Plan changes take effect only after a verified, signed webhook.** Replayed webhooks are ignored.
- **Failed payments:** the customer gets a 7-day grace period and is then moved to Free automatically. This is checked every hour.
- **Live changes:** when a plan changes for any reason (payment, cancellation, failed payment or a staff action), every server agent of that organisation switches the premium features on or off within about a minute, with no reinstall. After a downgrade, the premium dashboard locks and old premium data ages out after 30 days.
- **Status:** the billing code is complete and tested against mock providers. It needs live Razorpay and Stripe keys before it can take payment.
- **Still to build:**
  - Charging for extra servers.
  - Self-service plan changes for Razorpay customers.
  - GST invoice PDFs with sequential numbering.
  - Charging for telemetry above the included volume.

## 7. Running the business: platform admin

YuktiOps staff have a separate admin area at `/admin`. Staff accounts are created from the command line, and nobody can sign up as staff.

- **Overview:** organisations, users, active agents, MRR by plan (comped accounts are shown separately), sign-ups per day, and ingest and queue health.
- **Organisations:**
  - Search and filter by plan or status.
  - The detail page shows members, subscription, invoices, servers, checks, telemetry use and history.
  - Staff can change, comp or extend a plan, and suspend or reactivate an organisation.
- **Users:** search, disable (which signs the user out everywhere) and re-enable.
- **Audit log:** every staff action is recorded with who did it and when.
- **What suspension does:**
  - The customer sees a full-page notice.
  - Their API calls are refused.
  - Their agents' data is rejected.
  - Their checks and alerts stop.

## 8. Customer experience

- **Onboarding wizard:** where it runs (Ubuntu/Debian, RHEL family, other Linux, Docker, or shared hosting only), what to monitor, a settings review, then the install.
  - **Install options:** a one-command install, package downloads (.deb, .rpm, .tar.gz) or Docker.
  - The wizard then waits and shows "Connected!" when the first data arrives.
  - **Goal:** from the landing page to a connected server in under 5 minutes.
- **Troubleshooting:**
  - Every server has a Connection page that explains problems in plain English: a blocked network, a wrong clock, a revoked key, or a plan limit reached.
  - On the server, `yuktiops-agent doctor` prints the same fixes.
- **Alerts:**
  - **One-click templates:**
    - Server down
    - Disk almost full
    - CPU high
    - Memory almost full
    - Website down
    - Website slow
    - SSL certificate expiring
    - Domain expiring
    - Container stopped
    - Service stopped
  - **Plain-language editor:** for example "Alert me when disk space used is above 85% for 5 minutes on all servers".
  - **Delivery:** Email, Telegram, Slack, Discord and signed webhooks, each with a "Send test" button.
  - New organisations start with sensible default rules already on.
- **Team access:** Owner, Admin and Viewer roles, invites by email, and plan member limits.
- **Look:** a light dashboard in the logo's colours with a dark mode (brand kit colours, Plus Jakarta Sans). It works on phones down to 375 px wide.

## 9. Trust and security

These are selling points as much as engineering choices.

- **The agent never runs commands sent from YuktiOps.** Remote settings can only switch built-in, read-only collectors on or off.
- **Database passwords never leave the customer's server.** YuktiOps stores only a reference name. The secret stays in a local file with restricted permissions, or in an environment variable. The setup guide also shows how to create a least-privilege monitoring user.
- **One account install key, shown once and stored only as a hash.** Each server gets its own credential, which can be revoked on its own.
- **Separate keys for app telemetry.** They are write-only and kept apart from the install key.
- **Hard tenant isolation for premium metrics.** The organisation is set on the server side and is never taken from the agent.
- **Strict web security:**
  - httpOnly session cookies
  - CSRF protection
  - Login rate limits and lockouts
  - CSP and HSTS headers
  - HTTPS-only agent traffic
- **Small footprint:** the agent targets under 25 MB of RAM and under 1% CPU, and is hard-capped by its systemd service. It runs as an unprivileged user.

## 10. Technology and cost to run

| Part | Technology |
|---|---|
| Dashboard | React, Vite, Tailwind, shadcn/ui |
| API and workers | Node.js (Express, Prisma, Zod), with workers split by role on BullMQ |
| Server metrics | PostgreSQL 16 with TimescaleDB (raw 30-second data plus 5-minute and 1-hour rollups) |
| Premium metrics | VictoriaMetrics (PromQL-compatible, about 10× lighter than Prometheus) |
| Traces and logs | ClickHouse |
| Shared state and queues | Redis 7 |
| Agent | One static Go binary for Linux amd64, arm64 and armv7 (Windows and macOS are built but not yet packaged as installers) |
| Marketing site and docs | Astro |
| Hosting plan | Hetzner VM, Caddy, Cloudflare; agent downloads on Cloudflare R2 (no egress fees) |

**Design goals:**
- One server at launch.
- The API and workers scale out by adding more instances behind a load balancer.
- **Load-test target:** 5,000 agents on one 8-vCPU machine. 500 agents have been tested.
- Free and Starter customers add no premium-metrics storage cost, because those metrics are only collected on Pro and Business.

## 11. Where the product stands

**Built and tested:**
- Accounts and teams
- Install key and agent with installer
- Onboarding wizard and connection troubleshooting
- Server charts and Docker containers with live logs
- Services, including SQL Server and databases that need a password
- Websites & APIs
- Alerts and notification channels
- Billing code
- Marketing site and docs
- Scale-out architecture
- OpenTelemetry apps
- Premium dashboard and advanced metrics
- Live plan switching
- Platform admin

**Test results:** 231 backend tests, 40 frontend tests and the Go agent tests all pass.

**Before the first paying customer:**
1. **Accounts and keys:** live Razorpay and Stripe keys, the Hetzner, Cloudflare and R2 accounts and the domain.
2. **Infrastructure:** a production deployment and the first signed agent release.
3. **Verification:** a 24-hour agent soak test, a full load test at the target size, and hands-on testing of the new premium screens and of database logins against real MySQL, PostgreSQL and SQL Server.
4. **Legal text** reviewed by a lawyer, and real contact details.

## 12. Roadmap

| Next | What it adds for customers |
|---|---|
| Account gaps | Change name and password, transfer ownership, delete organisation |
| Database charts and alerts | Connections, queries per second, replication lag and cache hit rate, with matching alert templates |
| Billing completion | Extra-server charges, Razorpay self-service, GST invoice PDFs |
| Public status pages | A branded status page per customer on `status.yuktiops.com` or the customer's own domain (an upsell) |
| Multi-region checks | Checks from 3 regions, with "down" declared only when 2 of 3 agree (fewer false alarms) |
| Integrations | Read API, Prometheus export, PagerDuty and Opsgenie |
| Agent distribution | apt and yum repositories, signed auto-update, open-source agent |
| Windows and macOS agents | Signed installers, Windows Server first |
| Server log tail | Files and journald, searched together with app logs |
| Groups | Tag and filter resources, and give viewers access to one group only |
| Launch | Production deployment, beta invites, first external customer |

## 13. Key risks and open decisions

- **Pricing is still seed data.** The prices above are a starting point and haven't been tested with the market.
- **Revenue left on the table:** extra-server and extra-telemetry charging don't exist yet, so customers over their limits must upgrade or remove resources.
- **Linux only at launch.** Windows servers are a meaningful share of the small-business market.
- **Three data stores to run** (PostgreSQL/Timescale, ClickHouse and VictoriaMetrics) plus Redis. Managed services could reduce the operations work later.
- **Dependence on outside accounts.** Payments, hosting and agent signing all need accounts that don't exist yet.
