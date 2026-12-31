# Setting up AURIX's desktop on a PC

Everything here is done by the owner, on one PC, and can be undone by deleting one virtual machine. What it does and may do: `docs/HANDS.md`.
Nothing below has been tried on a real machine yet, so stop at the first NO-GO.

## 1. Can this PC do it? (reads only)

    python hands_agent/preflight.py

It needs 8 GB of free memory, 40 GB of free disk, 6 processor threads and hardware virtualization. Do not use the machine AURIX runs on.

## 2. The virtual machine

Install [Multipass](https://multipass.run), then, in this folder:

    multipass launch 24.04 --name aurix-hands --cpus 4 --memory 6G --disk 30G --cloud-init vm/cloud-init.yaml --timeout 1800
    multipass transfer --recursive vm aurix-hands:/home/ubuntu/vm
    multipass exec aurix-hands -- sudo install -m 755 vm/hands-start /usr/local/bin/hands-start
    multipass exec aurix-hands -- sudo cp -rT vm/practice /usr/local/share/hands-practice

`cloud-init.yaml` makes the desktop, a user `hands` without a password or sudo, and a certificate and token that exist only there.

## 3. NOCA's computer controller, version v0.0.2

Inside the machine (`multipass shell aurix-hands`):

    sudo git clone --depth 1 --branch v0.0.2 https://github.com/NVIDIA/NOCA /opt/noca
    git -C /opt/noca rev-parse HEAD                            # write this down: a version name can be moved, this cannot
    sudo python3 -m venv /opt/noca/venv

Then follow "Install from source" in `/opt/noca/controllers/README.md`, with `/opt/noca/venv` as the environment, for the **computer**
controller. The browser and terminal controllers are not used and should not be started; `run_executables.sh` starts all three, so don't
use it. Then:

    sudo systemctl start hands-controls
    systemctl status hands-desktop hands-controls

## 4. Keys

On the PC, in a new folder only you can read and outside this repo:

    multipass exec aurix-hands -- sudo install -o ubuntu -m 600 /etc/hands/token /etc/hands/cert.pem /home/ubuntu/
    multipass transfer aurix-hands:/home/ubuntu/token aurix-hands:/home/ubuntu/cert.pem .
    multipass exec aurix-hands -- rm /home/ubuntu/token /home/ubuntu/cert.pem
    python -c "import secrets; open('aurix.key', 'w').write(secrets.token_hex(32))"

Put the content of `aurix.key` in AURIX's `.env` as `AURIX_HANDS_HMAC_KEY`. Then write `config.json` there:

    {
      "aurix_url": "http://AURIX-ADDRESS:7000",
      "key_file": "aurix.key",
      "controller_token_file": "token",
      "controller_ca_file": "cert.pem",
      "inbox": ""
    }

File names are looked up next to `config.json`. `inbox` may name one folder. Its content is copied into the desktop at each start, and nothing is ever copied back.
Never put these files in the repo.

## 5. Check, seal, snapshot

    python agent.py check config.json

This compares every request the agent makes with what the running controller says it accepts. NO-GO names the difference; a few request
bodies are not shown in NVIDIA's guide, so a difference here is quite possible and is fixed in `noca.py`.

Then cut the machine off from everything but this PC, and prove it (name your router and the AURIX machine):

    multipass exec aurix-hands -- sudo bash vm/seal.sh
    multipass exec aurix-hands -- sudo install -m 755 vm/verify_isolation.sh /usr/local/bin/verify-isolation
    python agent.py proxy config.json                          # in another window: the machine's only way out, opening nothing
    multipass exec aurix-hands -- sudo -u hands verify-isolation ROUTER-ADDRESS AURIX-ADDRESS

If the proxy does not answer, this PC's firewall blocks port 3128: allow it for the virtual network only. GO means the machine reaches
nothing else. End the proxy (Ctrl+C) and keep this state as the one every mission starts from:

    multipass stop aurix-hands
    multipass snapshot aurix-hands --name clean

## 6. Use

Set `AURIX_HANDS=1` in AURIX's `.env`, restart AURIX, start the agent (`python agent.py run config.json`), and say
`do: practice on your desktop`. Watch it at `/hands`.

## Files

| | |
|---|---|
| `preflight.py` | can this PC host it; reads only |
| `agent.py` | calls out to AURIX, starts, resets and stops the one machine `aurix-hands` |
| `noca.py` | the only file that knows NOCA's requests |
| `egress.py` | the machine's only way out: the sites of the running mission, never a private address |
| `vm/` | what is put inside the machine |
