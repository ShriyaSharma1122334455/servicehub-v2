# Deploying ServiceHub to AWS

A step-by-step guide for putting ServiceHub online on AWS for (nearly) nothing.
Each step says **what** to do and **why**, so you learn the AWS pieces as you go.

- **Time:** about 2 hours the first time.
- **Cost:** about $17/month, paid entirely from the free credits of a new AWS
  account. On the **Free plan** AWS cannot charge your card at all (see Step 1).
- **You'll need:** an email address not used for AWS before, a phone, and a card
  (AWS checks it is real; the Free plan does not charge it).

> If a screen in the AWS console looks different from what's written here (AWS
> changes its console often), stop and paste what you see into the chat.

---

## What we're building

```
                         ┌──────────────── AWS ───────────────────────────────────┐
                         │                                                        │
 Browser ──HTTPS──► CloudFront (https://dxxxx.cloudfront.net)                     │
                         │   ├── /*      ──► S3 bucket: the built React website   │
                         │   └── /api/*  ──► EC2 server (port 80, CloudFront only)│
                         │                      Docker: api · redis · postgres    │
                         │                              worker ──► SQS (Step 14)  │
                         │                              vda ──► Gemini (Step 15)  │
                         │                         │                              │
                         │                         └─ nightly pg_dump ──► S3      │
                         └────────────────────────────────────────────────────────┘
```

| Piece | What it does | Why this choice |
|---|---|---|
| **CloudFront** | AWS's CDN. One HTTPS address for the whole app; sends `/api/*` to the server and everything else to S3. | Free HTTPS without buying a domain. One address for site + API means the login cookie is first-party, so browsers never block it. |
| **S3 (site bucket)** | Stores the website files. Private: only CloudFront can read it. | Static files don't need a server. |
| **EC2 (t4g.small)** | A small Linux server (2 vCPU Arm, 2 GB RAM) running our Docker containers. | The same Docker setup we tested locally. Arm (`g`) instances are cheaper than Intel ones. |
| **PostgreSQL + Redis in Docker** | Database and cache, on the same server. | Saves ~$12–15/month versus RDS. We do our own backups instead (next row). |
| **S3 (backup bucket)** | Nightly database backups, kept 14 days. | If the server dies, we rebuild it and restore last night's backup. |
| **IAM role** | Lets the server upload to S3 without any password or key stored on it. | The AWS way: temporary credentials, least privilege. |
| **Session Manager** | A terminal to the server from the browser. | No SSH port open to the internet, no key file to lose. |
| **Budgets** | Emails you if spending goes above $5. | Nothing should ever cost money; this tells you early if something does. |

**What runs where:** the code on the server is a `git clone` of this repo.
`deploy/aws/deploy.sh` pulls the latest `main`, rebuilds the API, builds the
website and uploads it to S3. Secrets live only in `deploy/aws/.env` on the server.

**Before you start:** the deploy files must be on `main`, so merge the
`feat/deploy` PR first.

---

## Step 1 — Create the AWS account (Free plan)

1. Go to <https://aws.amazon.com> → **Create an AWS account**.
2. Use your own email. Account name: `servicehub`.
3. When asked to choose a plan, pick **Free plan**.
4. Finish phone and card verification.

**Why the Free plan:** you get $100 in credits (plus up to $100 more for trying
services, see Step 3). On the Free plan, AWS can't charge your card. The plan
ends after **6 months** or when the credits run out. You can then upgrade to the
paid plan to keep the site, or let it close; AWS keeps the data for 90 days.

**Never do these** (they move the account to the paid plan and stop the credits):
AWS Organizations, Control Tower, the AWS Partner Network.

## Step 2 — Secure the account

You're signed in as the **root user**, which can do anything, including closing
the account. We lock it away and use a normal admin user day to day.

1. Top right → your account name → **Security credentials** → **Assign MFA
   device**. Use an authenticator app (Google Authenticator, Authy, 1Password…).
2. Open **IAM** (search bar at the top) → **Users** → **Create user**:
   - Name: `shri-admin`, tick **Provide user access to the AWS Management Console**,
     choose **I want to create an IAM user**, set a custom password.
   - Permissions: **Attach policies directly** → `AdministratorAccess`.
3. Open the new user → **Security credentials** → **Assign MFA device**.
4. IAM **Dashboard** → copy the **Sign-in URL for IAM users**. Sign out, then
   sign in at that URL as `shri-admin`. Use this user from now on.

Don't create access keys. Nothing in this guide needs them.

## Step 3 — Region and budget

1. Top right, choose the region **US East (N. Virginia) us-east-1**. Use this
   region for everything. It's usually the cheapest and gets new features first.
2. Search **Budgets** → **Create budget** → **Use a template** →
   **Monthly cost budget** → amount **$5**, enter your email → **Create**.

**Why:** our plan costs ~$17/month, all from credits. The budget emails you as
soon as *real* charges go above $5, so a mistake can't stay hidden.

**Bonus credits:** on **Console Home**, the **Explore AWS** widget lists
activities worth $20 each (up to $100 in total). Setting up a budget is one of
them. Launching an EC2 instance and creating an RDS database also count, if you
want to try those separately later.

## Step 4 — Two S3 buckets

S3 bucket names are global across all of AWS, so add something unique, e.g. your
initials and a number.

**Site bucket** (the website):

1. **S3** → **Create bucket** → name `servicehub-site-<unique>`, for example
   `servicehub-site-ss2026`.
2. Leave **Block all public access** turned **on**. CloudFront will read it
   privately (Step 9), so the bucket never needs to be public.
3. **Create bucket**.

**Backup bucket** (database backups):

1. **Create bucket** → name `servicehub-backups-<unique>`, public access blocked.
2. Open it → **Management** → **Create lifecycle rule**:
   - Name `delete-old-backups`, scope **Apply to all objects in the bucket**
     (tick the acknowledgement).
   - Action: **Expire current versions of objects** → **14** days.

**Why the lifecycle rule:** old backups are deleted automatically, so storage
stays a few MB and costs nothing.

Write both bucket names down.

## Step 5 — IAM role for the server

A *role* is a set of permissions that a machine can take on. The server gets
short-lived credentials from it automatically. No password or key is ever stored
on the server.

1. **IAM** → **Roles** → **Create role** → trusted entity **AWS service**,
   use case **EC2** → **Next**.
2. Attach **`AmazonSSMManagedInstanceCore`**. This lets you open a terminal
   through Session Manager. → **Next** → name `servicehub-ec2` → **Create role**.
3. Open the role → **Add permissions** → **Create inline policy** → **JSON**,
   paste the policy below with your two bucket names → name `servicehub-s3` → **Create**.

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "ListBuckets",
      "Effect": "Allow",
      "Action": "s3:ListBucket",
      "Resource": [
        "arn:aws:s3:::SITE-BUCKET-NAME",
        "arn:aws:s3:::BACKUP-BUCKET-NAME"
      ]
    },
    {
      "Sid": "UploadWebsite",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
      "Resource": "arn:aws:s3:::SITE-BUCKET-NAME/*"
    },
    {
      "Sid": "WriteAndReadBackups",
      "Effect": "Allow",
      "Action": ["s3:GetObject", "s3:PutObject"],
      "Resource": "arn:aws:s3:::BACKUP-BUCKET-NAME/*"
    }
  ]
}
```

**Why so narrow ("least privilege"):** if someone ever broke into the server,
the worst they could do is touch these two buckets. They couldn't delete
backups, and they couldn't touch anything else in your account.

(Step 10 adds one more permission, for CloudFront refreshes, once the
distribution exists.)

## Step 6 — Security group (the server's firewall)

1. **EC2** → **Security Groups** → **Create security group**:
   - Name `servicehub-web`, VPC: the default one.
   - **Inbound rules** → **Add rule**: Type **HTTP** (port 80), Source **Custom**.
     In the source box, type `cloudfront` and pick the prefix list
     **`com.amazonaws.global.cloudfront.origin-facing`**.
   - **Outbound rules**: leave the default (all traffic allowed).
2. **Create security group**.

**Why:** the server only accepts web traffic from CloudFront's servers, so nobody
can skip CloudFront and hit the API directly. There's **no SSH rule (port 22)**,
because we connect through Session Manager instead. The database and Redis have
no ports open at all.

## Step 7 — Launch the server

1. **EC2** → **Instances** → **Launch instances**.
2. **Name:** `servicehub`.
3. **Image:** **Ubuntu** → the newest **Ubuntu Server LTS**, architecture
   **64-bit (Arm)**.
4. **Instance type:** `t4g.small`.
5. **Key pair:** **Proceed without a key pair**. Session Manager doesn't need one.
6. **Network settings** → **Edit** → **Select existing security group** →
   `servicehub-web`. Leave **Auto-assign public IP** on.
7. **Storage:** `20` GiB, **gp3**.
8. **Advanced details:**
   - **IAM instance profile:** `servicehub-ec2`.
   - **Credit specification:** **Standard**. ⚠️ Important. T-family servers
     default to *Unlimited*, which charges extra if the CPU stays busy for a long
     time. *Standard* slows the server down instead of charging you.
9. **Launch instance**.

## Step 8 — A fixed public address (Elastic IP)

A server's public IP changes every time it stops and starts. CloudFront needs an
address that never changes.

1. **EC2** → **Elastic IPs** → **Allocate Elastic IP address** → **Allocate**.
2. Select it → **Actions** → **Associate Elastic IP address** → instance
   `servicehub` → **Associate**.
3. Open the instance and copy its **Public IPv4 DNS**. It looks like
   `ec2-3-91-12-34.compute-1.amazonaws.com`. You'll need it in Step 10.

**Cost note:** AWS charges for every public IPv4 address (~$3.60/month, from
credits). Keep exactly one, and if you ever delete the server, **release** the
Elastic IP too, or it keeps costing credits.

## Step 9 — Install Docker and start the app

1. **EC2** → select `servicehub` → **Connect** → **Session Manager** tab →
   **Connect**. A terminal opens in the browser. If the button is greyed out,
   wait 2–3 minutes after launch and refresh.
2. Switch to the normal `ubuntu` user:

```bash
sudo -iu ubuntu
```

3. Add **2 GB of swap**. This is disk space used as emergency memory, so builds
   don't crash a 2 GB server:

```bash
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

4. Install Docker from **Docker's official repository**. Ubuntu's own package is
   older and lacks `docker compose`.

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" \
  | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo usermod -aG docker ubuntu
sudo snap install aws-cli --classic
```

5. Log out and back in so the `docker` group applies: type `exit`, then
   `sudo -iu ubuntu` again. **Don't skip this.** Group changes only apply to
   a new login, and without it Docker answers "permission denied". Check that
   everything installed:

```bash
groups                      # must include "docker"
docker compose version && aws --version && aws sts get-caller-identity
```

The last command should print `"Arn": "...assumed-role/servicehub-ec2/..."`.
That proves the server is using the IAM role, with no keys.

6. Let the server read the repository. While the repo is **private**, GitHub
   won't accept a password for `git clone` (it stopped in 2021). Give the server
   a **deploy key** instead: an SSH key that can only *read* this one repo.

```bash
ssh-keygen -t ed25519 -C "servicehub-ec2" -f ~/.ssh/github_deploy -N ""
cat ~/.ssh/github_deploy.pub
```

   Copy the printed line (the *public* half, safe to share). On GitHub: the repo
   → **Settings** → **Deploy keys** → **Add deploy key**, title `servicehub-ec2`,
   paste it, leave **Allow write access** unticked → **Add key**. Then:

```bash
printf 'Host github.com\n  IdentityFile ~/.ssh/github_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
chmod 600 ~/.ssh/config
ssh-keyscan github.com >> ~/.ssh/known_hosts
ssh -T git@github.com        # "Hi …/servicehub-v2! You've successfully authenticated"
```

   (Once the repo is public, the plain `https://` clone works too, and the key
   does no harm.)

7. Get the code and create the secrets file:

```bash
git clone git@github.com:ShriyaSharma1122334455/servicehub-v2.git ~/servicehub
cd ~/servicehub/deploy/aws
cp .env.example .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
sed -i "s/^JWT_SECRET=.*/JWT_SECRET=$(openssl rand -hex 32)/" .env
nano .env
```

In `nano`, fill in `SITE_BUCKET` and `BACKUP_BUCKET` with your bucket names. Set
`SITE_URL=http://localhost` for now; Step 10 replaces it. Save with **Ctrl+O**,
**Enter**, then exit with **Ctrl+X**.

**Why generate secrets on the server:** they never pass through your laptop, the
chat or GitHub. Nobody else ever sees them.

8. Start everything. The first build takes ~5–8 minutes:

```bash
./deploy.sh
```

It should end with `{"status":"healthy","database":"up","redis":"up",...}`
and then upload the website to S3. The API applied all database migrations on
its first start.

## Step 10 — CloudFront: one HTTPS address for everything

1. **CloudFront** → **Create distribution**. If it asks for a pricing plan, pick
   **Free** or **Pay as you go**. Both cost $0 at our traffic. If the screens
   differ from below, paste them in the chat.
2. **Origin** (where the website comes from):
   - Origin type / domain: **Amazon S3** → your **site bucket**.
   - Origin access: **Origin access control settings (recommended)** → create a
     new OAC with the defaults.
   - If asked about **Web Application Firewall (WAF)**, choose **Do not enable**.
     It would cost money.
   - **Default root object:** `index.html`.
   - **Viewer protocol policy:** **Redirect HTTP to HTTPS**.
3. **Create distribution**. Then click **Copy policy** on the yellow banner →
   open the site bucket → **Permissions** → **Bucket policy** → **Edit** → paste
   → **Save**.
   *This policy lets only your distribution read the bucket. It's how a private
   bucket can still serve a public website.*
4. Add the API server. In the distribution → **Origins** → **Create origin**:
   - Origin domain: the **Public IPv4 DNS** from Step 8 (`ec2-…amazonaws.com`).
   - Protocol: **HTTP only**, port **80**. → **Create origin**.
5. **Behaviors** → **Create behavior**:
   - Path pattern: `/api/*`, Origin: the EC2 origin.
   - Viewer protocol policy: **Redirect HTTP to HTTPS**.
   - Allowed HTTP methods: **GET, HEAD, OPTIONS, PUT, POST, PATCH, DELETE**.
   - Cache policy: **CachingDisabled**. API answers are per user; never cache them.
   - Origin request policy: **AllViewerExceptHostHeader**. This forwards cookies,
     query strings and headers, which login and search need.
   - **Create behavior**.
6. Copy the distribution's **Domain name** (`dxxxx.cloudfront.net`) and its
   **ID**. The ID is on the **General** tab, or in the **ARN** after
   `distribution/`.
7. Let the server refresh CloudFront after each deploy. **IAM** → **Roles** →
   `servicehub-ec2` → `servicehub-s3` → **Edit** → add this statement (fill in
   your **account ID**, shown top right, and the **distribution ID**):

```json
    {
      "Sid": "RefreshWebsite",
      "Effect": "Allow",
      "Action": "cloudfront:CreateInvalidation",
      "Resource": "arn:aws:cloudfront::ACCOUNT-ID:distribution/DISTRIBUTION-ID"
    }
```

8. Back in the server terminal:

```bash
cd ~/servicehub/deploy/aws && nano .env
```

Set `SITE_URL=https://dxxxx.cloudfront.net` (no trailing slash) and
`DISTRIBUTION_ID=...`. Save, then:

```bash
./deploy.sh
```

Wait until the distribution's **Last modified** shows a date instead of
**Deploying** (~5 minutes), then open `https://dxxxx.cloudfront.net`. 🎉

## Step 11 — Demo data

A brand-new database has the service catalog (it's in the migrations) but no
providers, so search shows nothing. Load the demo marketplace:

```bash
cd ~/servicehub/deploy/aws
docker compose exec -T postgres psql -q -U servicehub -d servicehub -v ON_ERROR_STOP=1 \
  < ../../backend/db/seeds/dev_seed.sql > /dev/null && echo "✅ demo data loaded"
```

⚠️ These are the development accounts. Their shared password is written in
`backend/db/README.md`, so anyone can sign in as them on the live site. That's
fine for a demo, and it lets grant reviewers try it. The **Polish + demo seed**
step (Dec 27) replaces them with proper demo accounts. Load the seed only once:
a second run fails on duplicate IDs.

## Step 12 — Check it works

On `https://dxxxx.cloudfront.net`:

- [ ] The home page loads with a padlock (HTTPS).
- [ ] Searching `plumbr` finds the plumbing services.
- [ ] Clicking a category on the home page (e.g. Electrical) opens its list of services.
- [ ] Log in as a customer, reload the page, and you're still logged in (the cookie works).
- [ ] Book a slot; the confirmation page shows it.
- [ ] Log in as that provider (**Provider** tab); the request shows and **Accept** works.
- [ ] The API is not reachable directly: `http://<Elastic IP>/api/health` should
      time out, because only CloudFront is allowed in.

## Step 13 — Nightly backups

In the server terminal:

```bash
cd ~/servicehub/deploy/aws && ./backup.sh
```

You should see `✅ Backup uploaded: s3://…`. Then schedule it for every night at
03:00 UTC:

```bash
(crontab -l 2>/dev/null; echo "0 3 * * * $HOME/servicehub/deploy/aws/backup.sh >> $HOME/backup.log 2>&1") | crontab -
```

**A backup only counts once you've restored it.** Try it once (it restores into
a scratch database and doesn't touch the real one):

```bash
aws s3 ls s3://$(grep ^BACKUP_BUCKET .env | cut -d= -f2)/postgres/   # pick the newest file
aws s3 cp s3://<backup-bucket>/postgres/<file>.dump /tmp/test.dump
docker compose exec -T postgres createdb -U servicehub restore_test
docker compose exec -T postgres pg_restore -U servicehub -d restore_test --no-owner < /tmp/test.dump
docker compose exec -T postgres psql -U servicehub -d restore_test -c "select count(*) from users"
docker compose exec -T postgres dropdb -U servicehub restore_test && rm /tmp/test.dump
```

## Step 14 — The queue (SQS) for background work

When a booking changes (requested, accepted, declined, cancelled, completed),
the people involved get a notification under the bell icon. The work is done
off to the side, by a **worker**, so web requests never wait for it:

```
API: booking changes ─► outbox table (same transaction)
Worker: outbox ─► SQS queue ─► handler ─► notifications table ─► bell icon
                      └─ fails 5 times ─► dead-letter queue (DLQ), for a human
```

The worker already runs since the last deploy. Without a queue it hands
messages straight to the handler ("inline"). This step puts SQS in between.

**Why bother with a queue?** It *decouples* the two sides. If notifications
break, bookings keep working and messages wait safely in the queue. If a
message keeps failing, it's parked in the DLQ instead of blocking the rest. And
more workers can be added later without touching the API. **Cost:** SQS gives
1 million requests a month free, always; the worker uses ~130,000.

1. **SQS** (search bar) → **Create queue** → type **Standard**, name
   `servicehub-events-dlq`. Under **Configuration**, set **Message retention
   period** to **14 days** (the maximum: time to look into failures) → **Create queue**.
2. **Create queue** again → **Standard**, name `servicehub-events`:
   - **Visibility timeout:** `5 minutes`. A received message is hidden this
     long; if the worker doesn't delete it in time (failed or crashed), it
     reappears and is retried. It must be longer than the slowest job (a photo
     assessment takes up to ~2 minutes), or a message still being worked on
     reappears and counts as a failure. *(Created it with 30 seconds earlier?
     Open the queue → **Edit** → change it to 5 minutes → **Save**.)*
   - **Receive message wait time:** `20 seconds` (long polling: far fewer requests).
   - **Dead-letter queue:** **Enabled** → choose `servicehub-events-dlq`,
     **Maximum receives** `5`.
   - Leave encryption on the default (**SSE-SQS**, free) → **Create queue**.
3. Open `servicehub-events` and copy its **URL** and **ARN**.
4. Let the server use this queue (and only this one). **IAM** → **Roles** →
   `servicehub-ec2` → `servicehub-s3` → **Edit** → add a statement with your ARN:

```json
    {
      "Sid": "UseEventQueue",
      "Effect": "Allow",
      "Action": [
        "sqs:SendMessage",
        "sqs:ReceiveMessage",
        "sqs:DeleteMessage",
        "sqs:ChangeMessageVisibility",
        "sqs:GetQueueAttributes"
      ],
      "Resource": "arn:aws:sqs:us-east-1:ACCOUNT-ID:servicehub-events"
    }
```

   (`SendMessage` also covers sending in batches.)
5. Let containers use the IAM role. **EC2** → select `servicehub` → **Actions**
   → **Instance settings** → **Modify instance metadata options** → keep
   **IMDSv2: Required**, set **Metadata response hop limit** to **2** → **Save**.
   *Why:* the AWS SDK gets the role's temporary credentials from the server's
   metadata service. A Docker container is one network hop further away than
   the server itself, and with the default limit of 1 the answer never reaches it.
6. On the server:

```bash
cd ~/servicehub/deploy/aws && nano .env
```

   Set `QUEUE_URL=` to the queue URL from step 3 and check `AWS_REGION=us-east-1`.
   Save, then:

```bash
./deploy.sh
docker compose logs --tail 5 worker
```

   You should see `🛠️  Worker started (SQS queue)`. *(It says "inline" if
   `QUEUE_URL` is empty.)*
7. Try it: book something as a customer, then sign in as that provider. Within
   ~30 seconds the bell shows **New booking request**. Accept it, and the
   customer's bell shows **… accepted your booking**. In the SQS console, the
   queue's **Monitoring** tab shows the messages going through.

**Optional, and good to know: alert when something lands in the DLQ.**
**CloudWatch** → **Alarms** → **Create alarm** → metric **SQS** →
`servicehub-events-dlq` → `ApproximateNumberOfMessagesVisible`, threshold
**> 0**, notify your email via a new SNS topic. (10 alarms are free.)

**If the worker logs `Could not load credentials`:** the hop limit (step 5)
isn't 2 yet. **`AccessDenied`:** the queue ARN in the IAM statement doesn't
match. **Messages pile up in the DLQ:** `docker compose logs worker` shows why
they failed; use **Start DLQ redrive** in the SQS console to retry them after a fix.

---

## Step 15 — Photo assessment (Gemini API key)

Customers can upload a photo of a problem (a leak, a crack, pests) and get an
AI assessment, a price range, and the services that fit, ready to book. A small
Python service (**VDA**) runs next to the API on the same server. It has no
public port: only the API can call it, with a shared token that `deploy.sh`
creates. The AI model is **Gemini Flash-Lite** through Google's Gemini API, on the free
tier, with a Gemma 4 model as backup for when Flash-Lite is busy.

1. Go to **https://aistudio.google.com/apikey**, sign in with your Google
   account → **Create API key** → choose or create a Google Cloud project → copy
   the key (it starts with `AIza`).
   - **Free tier:** no card needed, with per-minute and per-day request limits.
     That's plenty for a demo.
   - **Good to know:** on the free tier, Google may use what you send it to
     improve its products. Fine for demo photos; for real customers you'd turn
     on billing (paid tier), which changes that.
2. On the server:

```bash
cd ~/servicehub/deploy/aws && nano .env
```

   Set `GEMINI_API_KEY=` to your key. Leave `VDA_SERVICE_API_KEY` alone:
   `deploy.sh` fills it in. Save, then:

```bash
./deploy.sh
docker compose ps vda                     # "Up … (healthy)"
```

   *If the first `./deploy.sh` after updating says `Run ./deploy.sh again; it
   creates VDA_SERVICE_API_KEY`, do exactly that. The run that pulled the new
   code was still using the old copy of the script.*
3. Try it: sign in as a customer → **Home** → the photo assessment card →
   upload a photo → you get a summary, a price range and up to 3 services →
   **Book** fills in the job description for you.

**Visitors without an account** get one free photo check a day. All of them
together are limited to 100 a day, so nobody can use up your AI quota. To change
that, add `GUEST_CHECKS_PER_DAY=50` (or `0` to switch it off) to the same `.env`
and run `docker compose up -d`.

**Without a key** everything else works; the photo page shows "temporarily
unavailable". **Speed:** usually 5–15 s per photo. If Flash-Lite is busy, VDA
tries a Gemma model once (`docker compose logs vda` shows "trying gemma-…"). **`API key not valid`** in `docker compose logs vda`: the key
was deleted or mistyped; create a new one. **Too many requests (429):** the
free tier's per-minute limit; wait a minute.

---

## Step 16 — Security headers for the website

The API already sends security headers (helmet). The website's files come from
S3, which sends none, so they come from two places:

- **The Content-Security-Policy is inside the page.** The build writes it into
  `index.html` (`cspInPage` in `frontend/vite.config.ts`). The browser only runs
  scripts from our own address, so even if someone slipped a `<script>` into a
  page, it wouldn't run. Nothing to set up: `./deploy.sh` is enough.
- **The rest come from CloudFront's ready-made policy.** Custom policies need the
  Business plan; this one works on every plan.

1. **CloudFront** → **Distributions** → yours → **Behaviors** → select
   **Default (\*)** → **Edit** → **Response headers policy**: under **Managed**,
   choose **SecurityHeadersPolicy** (not one with "CORS" in its name: those let
   every website read the files) → **Save changes**. Leave the `/api/*` behavior
   alone: the API sets its own.
2. Wait for **Deploying** to finish (~5 minutes), then check:

```bash
curl -sI https://dxxxx.cloudfront.net/ | grep -i -E "strict-transport|x-frame|x-content|referrer"
curl -s https://dxxxx.cloudfront.net/ | grep -c "Content-Security-Policy"     # 1
```

   Then open the site, sign in, open the chat, and look at the browser console
   (F12): there should be no red **Refused to load / Refused to execute** lines.

**What we don't get this way:** `Permissions-Policy` (switches off camera and
location access for scripts; ours never ask for them). `X-Frame-Options` is
`SAMEORIGIN` instead of `DENY`; other websites still can't show ours in a frame.

### Let photos through the firewall

CloudFront's plan comes with a firewall (AWS WAF). One of its rules blocks every
request over 8 KB, which is nearly every photo: uploads fail with a **403** from
CloudFront and never reach the API. Change that one rule:

1. **WAF & Shield** → **Protection packs (web ACLs)** (region **Global
   (CloudFront)**) → the one for your site → **Rules** → **Edit**.
2. **AWS-AWSManagedRulesCommonRuleSet** → **Single rule override** →
   `SizeRestrictions_BODY` → **Count** → **Save rule**.

The API has its own limits (10 MB for photos, 100 KB for everything else).
**Leave every other rule on.** `CrossSiteScripting_BODY` can also mistake hidden
notes inside a photo for a script; the website removes those before uploading
(`frontend/src/lib/cleanPhoto.ts`).

*The full set of headers is in `frontend/vite.config.ts` (for `npm run preview`)
and `frontend/security-headers.conf` (for the Docker nginx), so a policy problem
shows up locally first.*

---

## Day to day

**Deploy a new version** (after merging a PR):

```bash
cd ~/servicehub/deploy/aws && ./deploy.sh
```

Migrations run automatically when the API starts. *(Phase 2 makes GitHub Actions
do this on every merge.)*

**Look at logs:**

```bash
docker compose logs -f api            # live API logs (Ctrl+C to stop)
docker compose logs -f worker         # background worker: relayed / handled messages
docker compose logs -f vda            # photo assessments (Gemini errors show here)
docker compose ps                     # are all containers up and healthy?
free -h && df -h /                    # memory and disk
```

**Restore after a disaster** (server lost): launch a new server (Steps 7–9).
Before `./deploy.sh`, copy the old `.env` values back; you saved them, right?
Run `./deploy.sh`, then restore the newest backup into the real database with
`pg_restore --clean --if-exists -d servicehub`.

**Keep your secrets safe:** copy the server's `.env` into a password manager.
Without `POSTGRES_PASSWORD` you can't reuse the database volume, and a new
`JWT_SECRET` logs everyone out.

**Where the credits go:** **Billing and Cost Management** → **Credits** and
**Bills**. Expect roughly $0.55/day.

## Shutting it down (after the grant)

To stop all costs: **CloudFront** → disable, then delete the distribution →
**EC2** → terminate the instance → **Elastic IPs** → **Release** → **S3** →
empty and delete both buckets.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Session Manager **Connect** is greyed out | Wait 3 minutes after launch; check the instance has the `servicehub-ec2` role (Step 7.8). |
| `deploy.sh` stops with `Set JWT_SECRET…` | `.env` is missing a value. |
| Site loads but every API call gives **502** or **504** | The security group doesn't allow the CloudFront prefix list (Step 6), or the EC2 origin is not HTTP port 80 (Step 10.4). Check `curl localhost/api/health` on the server. |
| API calls give **403** `CORS` errors | `SITE_URL` in `.env` must exactly match the CloudFront address: `https://`, no trailing slash. Run `./deploy.sh` after changing it. |
| Site shows **AccessDenied** XML | The S3 bucket policy from Step 10.3 is missing. |
| Old version still showing after a deploy | Hard-refresh (Ctrl+Shift+R). `DISTRIBUTION_ID` must be set so `deploy.sh` refreshes CloudFront. |
| Pages don't update live (you must refresh to see a booking change) | In the browser's Network tab, look at `/api/events`. **503**: Redis is down (`docker compose ps`). Keeps reconnecting: check the `worker` and `api` logs. Pages still poll as a fallback, so nothing is lost. |
| Login works but you're logged out on reload | The `/api/*` behavior needs **AllViewerExceptHostHeader** (cookies are only forwarded with it). |

## What's next (and what to say in interviews)

- **Next:** GitHub Actions deploying on every merge, using OIDC so GitHub needs
  no AWS keys. (The SQS queue + worker is Step 14.)
- **How it would scale:** move Postgres to RDS (managed backups, failover, read
  replicas) and Redis to ElastiCache; run several API containers on ECS behind a
  load balancer. The app is already stateless (sessions in Postgres, cache in
  Redis), so this is configuration, not a rewrite. See `docs/system-design.md`.
- **Why we didn't start there:** RDS + ElastiCache + a load balancer cost more
  than our whole budget for a demo with no real traffic yet. Picking the
  cheapest setup that meets today's needs, and knowing the path to the next
  one, *is* the system-design skill.
