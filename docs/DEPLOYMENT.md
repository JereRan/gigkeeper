# Deploy GigKeeper to an Ubuntu VM

These are manual steps for the v0.1.0 closed beta. The templates assume Ubuntu Server 24.04 LTS with systemd. Confirm the OS and architecture before installing. GigKeeper makes outbound Discord Gateway and API connections. It requires no inbound application port, reverse proxy, public domain or TLS certificate. Keep your existing SSH access to the VM.

| Purpose | Example path |
| --- | --- |
| Application checkout and build | `/opt/gigkeeper` |
| Node.js executable | `/usr/local/bin/node` |
| Production environment | `/etc/gigkeeper/gigkeeper.env` |
| SQLite database | `/var/lib/gigkeeper/gigkeeper.sqlite` |
| Local backups | `/var/lib/gigkeeper/backups` |

## 1. Install Git and Node.js

From your normal SSH account with sudo access, install the prerequisites.

```sh
sudo apt update
sudo apt install --yes git curl ca-certificates openssh-client xz-utils
```

Install a current **Node.js 24 LTS** release, at least **24.16.0**, system-wide so systemd can run it. The example uses an official Linux binary. Select the tarball for `uname -m` (`linux-x64` for `x86_64`, or `linux-arm64` for `aarch64`).

1. Choose a specific Node.js 24 release from the [official downloads](https://nodejs.org/en/download). Download its Linux `.tar.xz` and matching `SHASUMS256.txt` from the same release directory. Follow the [signed checksum instructions](https://github.com/nodejs/node#verifying-binaries) to verify provenance.
2. With both files in the current directory, set `archive` to the downloaded filename and verify the checksum before extracting. Run these commands on a fresh VM, or adjust the symlink paths to avoid replacing an existing system-wide Node installation.

   ```sh
   archive='node-v24.X.Y-linux-x64.tar.xz'
   grep "  ${archive}$" SHASUMS256.txt | sha256sum --check
   # Continue only when the checksum reports OK.
   sudo install -d -m 0755 /opt/nodejs
   sudo tar --extract --xz --file "$archive" --directory /opt/nodejs --no-same-owner
   node_home="/opt/nodejs/${archive%.tar.xz}"
   sudo ln -s "$node_home/bin/node" /usr/local/bin/node
   sudo ln -s "$node_home/bin/npm" /usr/local/bin/npm
   /usr/local/bin/node --version
   /usr/local/bin/npm --version
   ```

## 2. Create the service account and clone the repository

Use your SSH account to fetch and build the code. Give the bot a separate system account with write access to the data directory.

```sh
sudo adduser --system --group --no-create-home --shell /usr/sbin/nologin gigkeeper
sudo install -d -m 0755 -o "$(id -un)" -g "$(id -gn)" /opt/gigkeeper
sudo install -d -m 0750 -o root -g gigkeeper /etc/gigkeeper
sudo install -d -m 0700 -o gigkeeper -g gigkeeper /var/lib/gigkeeper /var/lib/gigkeeper/backups
```

On the VM, generate a repository-specific key under your SSH account.

```sh
install -d -m 0700 ~/.ssh
ssh-keygen -t ed25519 -f ~/.ssh/gigkeeper_deploy -C "gigkeeper deploy"
cat ~/.ssh/gigkeeper_deploy.pub
```

In the GitHub repository, open **Settings → Deploy keys → Add deploy key**, paste the public key and leave **Allow write access** unchecked. Keep the private key on the VM. Add the following entry to your SSH configuration and set its permissions to `0600`. Verify GitHub's published host-key fingerprint the first time SSH prompts you.

```sshconfig
Host github-gigkeeper
    HostName github.com
    User git
    IdentityFile ~/.ssh/gigkeeper_deploy
    IdentitiesOnly yes
```

See GitHub's [read-only deploy key setup](https://docs.github.com/en/authentication/connecting-to-github-with-ssh/managing-deploy-keys#deploy-keys) and [SSH host-key fingerprints](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints).

```sh
chmod 0600 ~/.ssh/config
git clone git@github-gigkeeper:OWNER/Gigkeeper.git /opt/gigkeeper
cd /opt/gigkeeper
git switch --detach REVIEWED_COMMIT
npm ci --include=dev
npm run typecheck
npm test
npm run build
```

Replace `OWNER/Gigkeeper.git` and `REVIEWED_COMMIT` with the actual repository and approved commit. Keep the checkout and its build readable by the service account, with write access limited to your deployment account.

## 3. Set the environment and choose the initial data

Create the environment file once on the fresh VM and edit it with `sudoedit`.

```sh
sudo install -m 0640 -o root -g gigkeeper /dev/null /etc/gigkeeper/gigkeeper.env
sudoedit /etc/gigkeeper/gigkeeper.env
```

```dotenv
DISCORD_TOKEN=replace-with-bot-token
DISCORD_APPLICATION_ID=replace-with-application-id
DISCORD_GUILD_ID=replace-with-headquarters-server-id
GIGKEEPER_ADMIN_IDS=replace-with-owner-id,replace-with-second-admin-id
GIGKEEPER_DB_PATH=/var/lib/gigkeeper/gigkeeper.sqlite
GIGKEEPER_BACKUP_DIR=/var/lib/gigkeeper/backups
```

Use plain `KEY=value` entries. Use absolute production paths and keep the database outside the checkout. The unit templates allow writes under `/var/lib/gigkeeper`. If you change data or backup directories, create them with access for `gigkeeper` and adjust `ReadWritePaths` in the relevant units. Backup publication requires hard-link support in the destination filesystem. A local Linux filesystem such as ext4 can be used for staging backups before transferring them off-server.

Choose one starting point:

- **Fresh ledger.** Leave the target database path absent. Startup initializes the schema, headquarters and the three bands. Add band memberships and any additional Discord servers with the headquarters commands.
- **Transfer the existing ledger.** In the local checkout, build Part A, run `npm run db:backup` and verify the reported file with `npm run db:check -- "<snapshot path>"`. Transfer only that snapshot over SSH to the VM. Install it with mode `0600` and owner `gigkeeper:gigkeeper` in the VM backup directory. With the production bot still stopped, follow the restore steps below using that snapshot. Existing gigs, members and registered guilds carry over. Review which guilds should be active in the beta before refreshing commands.

**Stop the local bot before starting production with the same Discord token.** Keep it stopped for as long as production uses that token. If rolling back to a local instance, stop production first.

Register commands if this is the first registration for the application, the command definitions changed, or the configured headquarters or active guilds changed. Run the compiled registration entry point with the same environment as the service. It publishes only to the registered guilds and returns a nonzero status if any guild fails.

```sh
cd /opt/gigkeeper
sudo -u gigkeeper /usr/local/bin/node --env-file=/etc/gigkeeper/gigkeeper.env dist/register.js
```

## 4. Install and start the systemd units

```sh
cd /opt/gigkeeper
sudo install -m 0644 deploy/systemd/gigkeeper.service /etc/systemd/system/
sudo install -m 0644 deploy/systemd/gigkeeper-backup.service /etc/systemd/system/
sudo install -m 0644 deploy/systemd/gigkeeper-backup.timer /etc/systemd/system/
sudo systemd-analyze verify /etc/systemd/system/gigkeeper.service \
  /etc/systemd/system/gigkeeper-backup.service /etc/systemd/system/gigkeeper-backup.timer
sudo systemctl daemon-reload
sudo systemctl enable --now gigkeeper.service
sudo systemctl status gigkeeper.service
sudo journalctl -u gigkeeper.service -b -n 100 --no-pager
```

Check for the ready message and run `/ping` in headquarters. Use `sudo journalctl -u gigkeeper.service -f` to follow logs. The unit restarts after failures, subject to its start limit. If persistent configuration errors hit the limit, correct the configuration, then run `sudo systemctl reset-failed gigkeeper.service` and start it again. A normal stop lets the bot finish active interactions and close SQLite within the unit's stop timeout.

## 5. Enable and verify backups

```sh
sudo systemctl start gigkeeper-backup.service
sudo journalctl -u gigkeeper-backup.service -n 30 --no-pager
sudo systemctl enable --now gigkeeper-backup.timer
systemctl list-timers --all gigkeeper-backup.timer
```

The timer runs daily at 04:15 VM time and catches a missed run after downtime. The backup service can run alongside the bot. It uses SQLite's [online backup API](https://nodejs.org/download/release/v24.15.0/docs/api/sqlite.html#sqlitebackupsource-db-path-options), verifies integrity and foreign keys, and publishes a timestamped UTC snapshot. Check the service log for the verified filename and keep an eye on available disk space.

Start with a target retention of 14 days. The timer creates backups without pruning them. Decide the actual retention and off-server destination during Part B. Keep restore-preservation and pre-deployment snapshots until you are satisfied with recovery. Transfer verified snapshots to the chosen off-server destination over a secure channel, restrict access to them, and confirm a transferred copy can be verified.

## 6. Restore and verify a snapshot

Use a verified snapshot made by the maintenance tool. To rehearse without touching production, point `GIGKEEPER_DB_PATH` at a separate test location, restore there and verify that file without running a second Discord bot.

1. Stop the bot and pause the timer. Wait for any running backup service or manual backup or registration to finish. Close other SQLite tools connected to the target, and check that the bot is inactive.

   ```sh
   sudo systemctl stop gigkeeper-backup.timer gigkeeper.service
   sudo systemctl is-active gigkeeper.service gigkeeper-backup.service
   ```

2. Set `snapshot` to the actual verified file. Run the commands from the checkout using the production environment file.

   ```sh
   cd /opt/gigkeeper
   snapshot='/var/lib/gigkeeper/backups/REPLACE-WITH-VERIFIED-BACKUP.sqlite'
   sudo -u gigkeeper /usr/local/bin/node --env-file=/etc/gigkeeper/gigkeeper.env \
     dist/db-maintenance.js check "$snapshot"
   sudo -u gigkeeper /usr/local/bin/node --env-file=/etc/gigkeeper/gigkeeper.env \
     dist/db-maintenance.js restore "$snapshot" --confirm-stopped
   sudo -u gigkeeper /usr/local/bin/node --env-file=/etc/gigkeeper/gigkeeper.env \
     dist/db-maintenance.js check /var/lib/gigkeeper/gigkeeper.sqlite
   ```

   Restore stages and checks the replacement, then saves a verified `gigkeeper-before-restore-*.sqlite` snapshot of an existing database before replacing it. The restore fails if an existing database cannot be preserved or if unresolved SQLite sidecars remain. Investigate those conditions while stopped and keep the original file and its sidecars together for recovery. The lock coordinates GigKeeper's Part A tools. It cannot stop older releases, external SQLite tools or a process using a different database path.

3. Check all maintenance commands succeeded, then start the app and resume the timer if it was in use. Check journald, `/ping`, known gig IDs and the expected membership and server lists.

   ```sh
   sudo systemctl start gigkeeper.service gigkeeper-backup.timer
   sudo journalctl -u gigkeeper.service -n 50 --no-pager
   ```

## 7. Update or roll back

1. Record the currently deployed commit with `git rev-parse HEAD`. Fetch the reviewed update and confirm your checkout has no unexpected changes.
2. Pause the timer and gracefully stop the bot. Run `sudo systemctl start gigkeeper-backup.service` and record the verified backup path from journald. With the bot stopped, this snapshot captures all committed changes up to the deployment.
3. Check out the reviewed commit, run `npm ci --include=dev`, `npm run typecheck`, `npm test` and `npm run build`. Install revised units and run `systemctl daemon-reload` if they changed. Re-register commands if definitions changed.
4. Start the bot, verify logs and perform a Discord smoke test before resuming the timer.

For rollback, stop the bot, pause backups and check whether the previous checkout can safely open the current schema. If compatible, keep the current database, switch back to the recorded commit, reinstall dependencies, rebuild, and re-register the previous command definitions if needed. If incompatible, use the Part A maintenance build to restore the pre-deployment snapshot first. That rolls the ledger back to the snapshot time. The restore preserves the newer ledger separately for reconciliation. Confirm the rollback release honors `GIGKEEPER_DB_PATH` before starting it with these units. Releases before Part A used a fixed path inside their working directory.

## 8. Verify reboot and close out Part B

Schedule a VM reboot after the deploy, then reconnect over SSH.

```sh
systemctl is-enabled gigkeeper.service gigkeeper-backup.timer
systemctl is-active gigkeeper.service gigkeeper-backup.timer
sudo journalctl -b -u gigkeeper.service --no-pager
systemctl list-timers --all gigkeeper-backup.timer
```

Confirm the ready message, `/ping`, expected gigs, a verified backup and a restore rehearsal. Complete the [Milestone III multi-user and multi-server verification](../README.md#manually-verify-the-three-houses) during the closed beta. Record the VM OS, deployed commit, backup retention and off-server destination after those checks pass.
