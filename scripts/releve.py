"""Relevé PiVErt pour un seul nœud. Lecture locale, sans écriture ni accès aux invités."""
import json
import math
import re
import subprocess
import sys
import time


def read_command(cmd):
    if "--progress" in sys.argv[1:]:
        print("Lecture ·", " ".join(cmd), file=sys.stderr, flush=True)
    result = subprocess.run(
        cmd,
        capture_output=True, timeout=20, check=True,
    )
    return result.stdout


def get(path, *args):
    return json.loads(read_command(["/usr/bin/pvesh", "get", path, *args, "--output-format", "json"]))


def optional(fn, *args):
    # Unavailable is distinct from an empty ruleset or an explicit disable.
    try:
        return fn(*args)
    except (OSError, KeyError, TypeError, ValueError, AttributeError, subprocess.SubprocessError):
        return None


def bit(value):
    if value in ("1", 1, "on", "yes", "true"):
        return True
    if value in ("0", 0, "off", "no", "false"):
        return False
    return None


def metrics(row):
    result = {}
    for key in ("cpu", "maxcpu", "mem", "maxmem", "disk", "maxdisk", "netin", "netout", "uptime"):
        value = row.get(key)
        if type(value) in (float, int) and 0 <= value <= 2**53 - 1 and math.isfinite(value):
            result[key] = value
    for key in ("status", "hastate"):
        value = row.get(key)
        if isinstance(value, str) and re.fullmatch(r"[a-z_-]{1,32}", value):
            result[key] = value
    return result


def storage(host, resources):
    # /nodes/.../storage can activate storage (e.g. mount NFS).
    # /cluster/resources lists enabled storage and cached statistics only.
    result = []
    for row in resources:
        if row.get("type") != "storage" or row.get("node") != host:
            continue
        result.append({
            "storage": row.get("storage"), "type": row.get("plugintype"), "content": row.get("content"),
            "used": row.get("disk"), "total": row.get("maxdisk"), "cached": True,
            "enabled": True, "shared": bit(row.get("shared")),
            "active": {"available": True, "unavailable": False}.get(row.get("status")),
        })
    return result


def disks(cfg, kind):
    pattern = r"rootfs|mp\d+" if kind == "lxc" else r"(?:scsi|sata|virtio|ide)\d+|efidisk0|tpmstate0"
    result = []
    for slot, spec in cfg.items():
        if not re.fullmatch(pattern, slot) or not isinstance(spec, str) or "media=cdrom" in spec:
            continue
        volume = spec.split(",")[0].split("=")[-1]
        match = re.match(r"^([a-zA-Z][a-zA-Z0-9._-]*):", volume)
        if match:
            result.append({"slot": slot, "storage": match.group(1)})
    return result


def xtables(binary):
    # Never export addresses, rule text, chain names or comments.
    text = read_command(["/usr/sbin/" + binary]).decode("utf-8", "replace")
    table, rules, policies = None, 0, {}
    for line in text.splitlines():
        if line.startswith("*"):
            table = line[1:]
        elif line == "COMMIT":
            table = None
        elif line.startswith("-A "):
            rules += 1
        elif table == "filter":
            match = re.match(r"^:(INPUT|OUTPUT|FORWARD) (ACCEPT|DROP) ", line)
            if match:
                policies[match.group(1)] = match.group(2)
    return {"rules": rules, "policies": policies}


def nftables():
    rows = json.loads(read_command(["/usr/sbin/nft", "-j", "list", "ruleset"]))["nftables"]
    chains = []
    for entry in rows:
        chain = entry.get("chain", {})
        if chain.get("type") == "filter" and chain.get("hook") in ("input", "forward", "output"):
            chains.append({k: chain.get(k) for k in ("family", "hook", "policy")})
    return {"rules": sum("rule" in row for row in rows), "chains": chains}


def firewall(host):
    cluster = optional(get, "/cluster/firewall/options") or {}
    local = optional(get, f"/nodes/{host}/firewall/options") or {}
    return {
        "datacenter": bit(cluster.get("enable")), "host": bit(local.get("enable")),
        "nftBackend": bit(local.get("nftables")),
        "ipv4": optional(xtables, "iptables-save"), "ipv6": optional(xtables, "ip6tables-save"),
        "nft": optional(nftables),
    }


def adapter(key, spec):
    fields = dict(part.split("=", 1) for part in spec.split(",") if "=" in part)
    bridge = fields.get("bridge", "")
    tag = fields.get("tag")
    if tag is not None:
        tag = int(tag) if tag.isdecimal() and 1 <= int(tag) <= 4094 else "unknown"
    return {
        "nic": key,
        "bridge": bridge if re.fullmatch(r"[a-zA-Z0-9_.-]{1,32}", bridge) else None,
        "tag": tag, "trunk": bool(fields.get("trunks")),
        # Proxmox filters a card only when it carries firewall=1: none on a card that was read is 0.
        "firewall": bit(fields.get("firewall", 0)),
    }


def collect():
    resources = get("/cluster/resources")
    collected = int(time.time() * 1000)
    nodes = [r for r in resources if r.get("type") == "node"]
    if len(nodes) != 1 or not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", nodes[0]["node"]):
        raise ValueError("Un seul nœud attendu")
    host = nodes[0]["node"]
    guests = []
    for row in resources:
        kind, vmid = row.get("type"), row.get("vmid")
        if kind not in ("lxc", "qemu") or bit(row.get("template")):
            continue
        if row.get("node") != host or not isinstance(vmid, int) or vmid < 100:
            raise ValueError("Inventaire incohérent")
        guest = {"kind": "CT" if kind == "lxc" else "VM", "id": vmid,
                 "name": row.get("name") or row.get("id") or f"{kind}-{vmid}", "ports": None,
                 "metrics": metrics(row)}
        try:
            cfg = get(f"/nodes/{host}/{kind}/{vmid}/config", "--current", "1")
            if not isinstance(cfg, dict):
                raise ValueError("Configuration indisponible")
            guest["ports"] = [adapter(k, v) for k, v in cfg.items() if re.fullmatch(r"net\d+", k)]
            guest["disks"] = disks(cfg, kind)
            if kind == "lxc":
                # Proxmox writes this key for unprivileged CTs only: none in a config that was read is 0.
                guest["unprivileged"] = bit(cfg.get("unprivileged", 0))
        except (subprocess.SubprocessError, ValueError, TypeError, AttributeError):
            guest["ports"] = None
            if "--progress" in sys.argv[1:]:
                print("Configuration indisponible ·", vmid, file=sys.stderr, flush=True)
        guests.append(guest)
    return {"format": "pve-manager-inventory-v1", "name": host, "guests": guests, "metrics": metrics(nodes[0]),
            "collectedAt": collected,
            "storage": optional(storage, host, resources), "firewall": optional(firewall, host)}


if __name__ == "__main__":
    try:
        print(json.dumps(collect(), ensure_ascii=True))
    except (OSError, KeyError, TypeError, ValueError, AttributeError, subprocess.SubprocessError):
        sys.exit("Lecture impossible. Vérifier pvesh, les droits et la présence d’un seul nœud.")
