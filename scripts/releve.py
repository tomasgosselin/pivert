"""Relevé PiVErt pour un seul nœud. Lecture locale, sans écriture ni accès aux invités."""
import ipaddress
import json
import math
import re
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor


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


def ip4(value):
    try:
        addr = ipaddress.IPv4Interface(value)
        if not (addr.ip.is_loopback or addr.ip.is_link_local or addr.ip.is_unspecified):
            return str(addr.ip)
    except (ValueError, TypeError):
        pass
    return None


def normalized_mac(value):
    if not isinstance(value, str) or not re.fullmatch(
            r'(?:[\da-f]{12}|(?:[\da-f]{2}:){5}[\da-f]{2}|(?:[\da-f]{2}-){5}[\da-f]{2}|(?:[\da-f]{4}\.){2}[\da-f]{4})',
            value, re.I):
        return None
    digits = re.sub(r'[:.-]', '', value.lower())
    return digits if digits not in ('0' * 12, 'f' * 12) else None


def live_addresses(row, ct):
    # Preserve only validated values, never the source row. An explicit empty
    # list is different from a missing address field or an unusable entry.
    values = set()
    partial = False
    items = row.get("ip-addresses")
    if items is not None and not isinstance(items, list):
        items = None
        partial = True
    pairs = []
    for item in items or []:
        if not isinstance(item, dict):
            partial = True
            continue
        family = item.get("ip-address-type")
        pairs.append((item.get("ip-address"), item.get("prefix"), family))
    if ct:
        for field in ("inet", "inet6"):
            value = row.get(field)
            if value:
                pairs.extend((v, None, field) for v in (value if isinstance(value, list) else [value]))
    for value, prefix, family in pairs:
        try:
            if not isinstance(value, str) or '%' in value:
                raise ValueError()
            ip, _, mask = value.partition("/")
            addr = ipaddress.ip_address(ip)
            allowed = (None, "inet", "ipv4") if addr.version == 4 else (None, "inet6", "ipv6")
            if family not in allowed or (mask and prefix is not None and str(prefix) != mask):
                raise ValueError()
            if prefix is not None:
                mask = str(prefix)
            if "/" in value or prefix is not None:
                if not re.fullmatch(r"[0-9]{1,3}", mask) or int(mask) > addr.max_prefixlen:
                    raise ValueError()
            if not addr.is_loopback and not addr.is_unspecified:
                values.add(str(addr) + ("/" + str(int(mask)) if mask else ""))
        except (ValueError, TypeError):
            partial = True
    for value in list(values):
        if "/" in value:
            values.discard(value.split("/")[0])
    if not pairs and items is None:
        partial = True
    return (sorted(values) if values or not partial else None), partial


def live_ports(cfg, kind, path, running):
    # Match the actual device, never assign an address based on list order.
    result = {}
    devices = {}
    expected = {}
    for key, spec in cfg.items():
        if not re.fullmatch(r"net\d+", key) or not isinstance(spec, str):
            continue
        parts = dict(p.split("=", 1) for p in spec.split(",") if "=" in p)
        if kind == "lxc":
            device = parts.get("name")
            expected[key] = normalized_mac(parts.get("hwaddr"))
        else:
            device = next((normalized_mac(v) for v in parts.values() if normalized_mac(v)), None)
        if device:
            devices[device] = key if device not in devices else None
        entry = {"addresses": None}
        source = parts if kind == "lxc" else dict(p.split("=", 1) for p in
                    str(cfg.get("ipconfig" + key[3:], "")).split(",") if "=" in p)
        ip = source.get("ip")
        if ip in ("dhcp", "manual") or ip4(ip):
            entry["configured"] = ip
        if ip4(source.get("gw")):
            entry["gateway"] = ip4(source["gw"])
        result[key] = entry
    if not running or not devices:
        return result
    if kind == "qemu":
        if not re.search(r"(?:^|,)(?:enabled=)?1(?:,|$)", str(cfg.get("agent", ""))):
            return result
        data = optional(get, path + "/agent/network-get-interfaces")
        rows = data.get("result") if isinstance(data, dict) else data
    else:
        rows = optional(get, path + "/interfaces")
    seen = set()
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        macs = {normalized_mac(row[k]) for k in ("hardware-address", "hw-address", "mac-address", "hwaddr", "macaddr", "address", "mac")
                if row.get(k)}
        device = row.get("name") if kind == "lxc" else (next(iter(macs)) if len(macs) == 1 else None)
        key = devices.get(device) if isinstance(device, str) else None
        if not key:
            continue
        entry = result[key]
        if (key in seen or len(macs) > 1 or None in macs or
                (expected.get(key) and macs and expected[key] not in macs)):
            entry.update(addresses=None, partial=True)
        else:
            entry["addresses"], partial = live_addresses(row, kind == "lxc")
            if partial:
                entry["partial"] = True
        seen.add(key)
    return result


def network_fields(config):
    return {k: v for k, v in config.items()
            if re.fullmatch(r'digest|net\d+|ipconfig\d+|agent|hostname|name|template', k)}


def collect(live=False):
    resources = get("/cluster/resources")
    collected = int(time.time() * 1000)
    nodes = [r for r in resources if r.get("type") == "node"]
    if len(nodes) != 1 or not re.fullmatch(r"[A-Za-z0-9_.-]{1,100}", nodes[0]["node"]):
        raise ValueError("Un seul nœud attendu")
    host = nodes[0]["node"]
    guests = []
    details = {}

    def read_guest(row):
        kind, vmid = row.get("type"), row.get("vmid")
        ports = None
        guest = {"kind": "CT" if kind == "lxc" else "VM", "id": vmid,
                 "name": row.get("name") or row.get("id") or f"{kind}-{vmid}", "ports": None,
                 "metrics": metrics(row)}
        try:
            cfg = get(f"/nodes/{host}/{kind}/{vmid}/config", "--current", "1")
            if not isinstance(cfg, dict):
                raise ValueError("Configuration indisponible")
            guest["ports"] = [adapter(k, v) for k, v in cfg.items() if re.fullmatch(r"net\d+", k)]
            guest["disks"] = disks(cfg, kind)
            if live:
                path = f"/nodes/{host}/{kind}/{vmid}"
                running = row.get("status") == "running"
                ports = optional(live_ports, cfg, kind, path, running)
                if running and ports and any(p["addresses"] is not None for p in ports.values()):
                    after = optional(get, path + "/config", "--current", "1")
                    if not isinstance(after, dict) or network_fields(after) != network_fields(cfg):
                        guest["ports"] = None
                        ports = None
            if kind == "lxc":
                # Proxmox writes this key for unprivileged CTs only: none in a config that was read is 0.
                guest["unprivileged"] = bit(cfg.get("unprivileged", 0))
        except (subprocess.SubprocessError, ValueError, TypeError, AttributeError):
            guest["ports"] = None
            if "--progress" in sys.argv[1:]:
                print("Configuration indisponible ·", vmid, file=sys.stderr, flush=True)
        return guest, ports

    rows = [r for r in resources if r.get("type") in ("lxc", "qemu") and not bit(r.get("template"))]
    if any(r.get("node") != host or type(r.get("vmid")) is not int or r["vmid"] < 100 for r in rows):
        raise ValueError("Inventaire incohérent")
    # Limit concurrent pvesh processes. Keep config -> addresses -> recheck
    # sequential for each guest, and emit the original resource order.
    with ThreadPoolExecutor(max_workers=4 if live else 1) as pool:
        if live:
            filters = pool.submit(optional, firewall, host)
            bridges = pool.submit(optional, get, f"/nodes/{host}/network")
        for guest, ports in pool.map(read_guest, rows):
            guests.append(guest)
            if live:
                details[str(guest["id"])] = ports
    extra = {}
    if live:
        networks = bridges.result()
        extra = {"live": {"ports": details, "bridges": [
            item.get("iface") for item in networks if isinstance(item, dict)
            and item.get("type") in ("bridge", "OVSBridge")] if isinstance(networks, list) else None}}
    return {**extra, "format": "pve-manager-inventory-v1", "name": host, "guests": guests, "metrics": metrics(nodes[0]),
            "collectedAt": collected,
            "storage": optional(storage, host, resources),
            "firewall": filters.result() if live else optional(firewall, host)}


if __name__ == "__main__":
    try:
        print(json.dumps(collect(live="--live" in sys.argv[1:]), ensure_ascii=True))
    except (OSError, KeyError, TypeError, ValueError, AttributeError, subprocess.SubprocessError):
        sys.exit("Lecture impossible. Vérifier pvesh, les droits et la présence d’un seul nœud.")
