import importlib.util
import json
from pathlib import Path
import subprocess
import unittest
import threading
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('releve', Path(__file__).resolve().parents[1] / 'scripts/releve.py')
releve = importlib.util.module_from_spec(spec)
spec.loader.exec_module(releve)


class CollectorTest(unittest.TestCase):
    def test_live_parallel_bounded_and_ordered(self):
        batch = threading.Barrier(4, timeout=3)
        def fake(path, *args):
            if path == '/cluster/resources':
                return [{'type': 'node', 'node': 'pve'}] + [
                    {'type': 'lxc', 'node': 'pve', 'vmid': i} for i in range(108, 100, -1)]
            if path.endswith('/config'):
                batch.wait()
                return {'net0': 'name=eth0,bridge=vmbr0,ip=dhcp'}
            raise PermissionError()
        with patch.object(releve, 'get', side_effect=fake), patch.object(releve, 'read_command', side_effect=PermissionError()):
            result = releve.collect(live=True)
        self.assertEqual([g['id'] for g in result['guests']], list(range(108, 100, -1)))
        self.assertEqual(result['live']['ports']['103']['net0']['configured'], 'dhcp')

    def test_only_projected_values(self):
        def fake(args, **opts):
            if args == ['/usr/sbin/iptables-save']:
                return subprocess.CompletedProcess(args, 0,
                    b'*filter\n:INPUT DROP [10:2]\n:OUTPUT ACCEPT [0:0]\n:PRIVATE - [0:0]\n'
                    b'-A INPUT -j PRIVATE\nCOMMIT\n*nat\n-A POSTROUTING -o PRIVATE\nCOMMIT\n')
            if args == ['/usr/sbin/ip6tables-save']:
                raise subprocess.CalledProcessError(1, args)
            if args == ['/usr/sbin/nft', '-j', 'list', 'ruleset']:
                ruleset = {'nftables': [{'chain': {'type': 'filter', 'hook': 'input',
                            'family': 'inet', 'policy': 'accept', 'name': 'PRIVATE'}},
                            {'rule': {'comment': 'PRIVATE'}}]}
                return subprocess.CompletedProcess(args, 0, json.dumps(ruleset).encode())
            self.assertEqual(args[:2], ['/usr/bin/pvesh', 'get'])
            self.assertEqual(args[-2:], ['--output-format', 'json'])
            if args[2] == '/cluster/resources':
                data = [
                    {'type': 'node', 'node': 'pve', 'cpu': 0.12, 'maxcpu': 8, 'mem': 1024, 'note': 'PRIVATE'},
                    {'type': 'storage', 'node': 'pve', 'storage': 'nvme', 'plugintype': 'zfspool',
                     'content': 'rootdir,images', 'status': 'available', 'shared': 0, 'disk': 90,
                     'maxdisk': 170, 'path': 'PRIVATE'},
                    {'type': 'lxc', 'node': 'pve', 'vmid': 100, 'name': 'blog',
                     'cpu': 0, 'maxmem': 1024, 'status': 'running', 'hastate': 'PRIVATE'},
                    {'type': 'qemu', 'node': 'pve', 'vmid': 101, 'name': 'router'},
                    {'type': 'qemu', 'node': 'pve', 'vmid': 102, 'template': 1},
                ]
            elif args[2] == '/cluster/firewall/options':
                data = {'enable': 1}
            elif args[2] == '/nodes/pve/firewall/options':
                data = {'enable': 0, 'nftables': 1}
            elif args[2] == '/nodes/pve/lxc/100/config':
                self.assertEqual(args[3:5], ['--current', '1'])
                data = {'net0': 'name=eth0,bridge=vmbr0,ip=dhcp,tag=10,firewall=0,hwaddr=PRIVATE',
                        'net1': 'bridge=vmbr1,trunks=50;51', 'password': 'PRIVATE',
                        'rootfs': 'nvme:PRIVATE,size=8G', 'mp1': '/PRIVATE,mp=/mnt'}
            else:
                self.assertEqual(args[2], '/nodes/pve/qemu/101/config')
                raise subprocess.TimeoutExpired(args, 20)
            return subprocess.CompletedProcess(args, 0, json.dumps(data).encode())
        with patch.object(subprocess, 'run', side_effect=fake):
            data = releve.collect()
        self.assertNotIn('PRIVATE', json.dumps(data))
        self.assertEqual(len(data['guests']), 2)
        blog, router = data['guests']
        self.assertEqual(data['metrics'], {'cpu': 0.12, 'maxcpu': 8, 'mem': 1024})
        self.assertEqual(blog['metrics'], {'cpu': 0, 'maxmem': 1024, 'status': 'running'})
        self.assertGreater(data['collectedAt'], 0)
        self.assertIsNone(router['ports'])
        self.assertIs(blog['unprivileged'], False)
        self.assertEqual(blog['ports'][0]['tag'], 10)
        self.assertIs(blog['ports'][0]['firewall'], False)
        self.assertIs(blog['ports'][1]['firewall'], False)
        self.assertTrue(blog['ports'][1]['trunk'])
        self.assertEqual(blog['disks'], [{'slot': 'rootfs', 'storage': 'nvme'}])
        self.assertEqual(data['storage'][0]['total'], 170)
        self.assertTrue(data['storage'][0]['cached'])
        self.assertNotIn('avail', data['storage'][0])
        self.assertIs(data['storage'][0]['shared'], False)
        fw = data['firewall']
        self.assertIs(fw['datacenter'], True)
        self.assertIs(fw['host'], False)
        self.assertIs(fw['nftBackend'], True)
        self.assertEqual(fw['ipv4'], {'rules': 2, 'policies': {'INPUT': 'DROP', 'OUTPUT': 'ACCEPT'}})
        self.assertIsNone(fw['ipv6'])
        self.assertEqual(fw['nft'], {'rules': 1, 'chains': [{'family': 'inet', 'hook': 'input', 'policy': 'accept'}]})

    def test_partial_and_empty(self):
        def fake(cmd):
            if len(cmd) > 2 and cmd[2] == '/cluster/resources':
                return b'[{"type":"node","node":"empty"}]'
            raise FileNotFoundError()
        with patch.object(releve, 'read_command', side_effect=fake):
            data = releve.collect()
        self.assertEqual(data['guests'], [])
        self.assertEqual(data['storage'], [])
        self.assertTrue(all(val is None for val in data['firewall'].values()))
        self.assertEqual(releve.disks({'scsi0': 'file=pool:disk,size=100G',
                        'ide2': 'local:iso/file.iso,media=cdrom', 'virtio1': '/dev/xyz'}, 'qemu'),
                         [{'slot': 'scsi0', 'storage': 'pool'}])

    def test_live_addresses_follow_the_card(self):
        ct = {'net0': 'name=eth0,bridge=vmbr0,ip=10.10.1.2/24,gw=10.10.1.1'}
        vm = {'agent': 'enabled=1', 'net1': 'virtio=00:01:02:AA:BB:CC,bridge=vmbr0'}
        with patch.object(releve, 'get', return_value=[{'name': 'docker0', 'inet': '172.17.0.1/16'},
                                                      {'name': 'eth0', 'inet': '10.10.1.3/24'}]):
            self.assertEqual(releve.live_ports(ct, 'lxc', 'path', True)['net0'],
                             {'configured': '10.10.1.2/24', 'gateway': '10.10.1.1', 'addresses': ['10.10.1.3/24']})
        with patch.object(releve, 'get', return_value={'result': [
                {'hardware-address': '00:01:02:aa:bb:cc', 'ip-addresses': [
                    {'ip-address': '127.0.0.1'}, {'ip-address': '10.20.1.4'}]}]}):
            self.assertEqual(releve.live_ports(vm, 'qemu', 'path', True)['net1']['addresses'], ['10.20.1.4'])
        with patch.object(releve, 'get', side_effect=PermissionError()):
            self.assertIsNone(releve.live_ports(vm, 'qemu', 'path', True)['net1']['addresses'])

    def test_complete_live_addresses_and_identity(self):
        ct = {'net0': 'name=eth0,bridge=vmbr0,hwaddr=AA:BB:CC:00:11:22'}
        row = {'name': 'eth0', 'hardware-address': 'aa-bb-cc-00-11-22',
               'inet': '10.0.0.8/23', 'inet6': '2001:0db8::5/64', 'ip-addresses': [
                   {'ip-address': '192.0.2.3', 'prefix': 25, 'ip-address-type': 'inet'},
                   {'ip-address': '2001:db8::5', 'prefix': 64, 'ip-address-type': 'inet6'},
                   {'ip-address': 'bad-private-data', 'prefix': 24}]}
        with patch.object(releve, 'get', return_value=[row]):
            port = releve.live_ports(ct, 'lxc', 'path', True)['net0']
            self.assertEqual(port['addresses'], ['10.0.0.8/23', '192.0.2.3/25', '2001:db8::5/64'])
            self.assertTrue(port['partial'])
            row['hwaddr'] = 'AA:BB:CC:00:11:23'
            self.assertIsNone(releve.live_ports(ct, 'lxc', 'path', True)['net0']['addresses'])

    def test_live_config_change_discards_the_port(self):
        configs = iter([{'net0': 'name=eth0,bridge=vmbr0,tag=10'},
                        {'net0': 'name=eth0,bridge=vmbr0,tag=30'}])
        def fake(path, *args):
            if path == '/cluster/resources':
                return [{'type': 'node', 'node': 'pve'},
                        {'type': 'lxc', 'node': 'pve', 'vmid': 121, 'status': 'running'}]
            if path.endswith('/config'):
                return next(configs)
            if path.endswith('/interfaces'):
                return [{'name': 'eth0', 'inet': '10.0.3.2/24'}]
            raise PermissionError()
        with patch.object(releve, 'get', side_effect=fake), patch.object(releve, 'read_command', side_effect=PermissionError()):
            data = releve.collect(live=True)
        self.assertIsNone(data['guests'][0]['ports'])
        self.assertNotIn('10.0.3.2', json.dumps(data))

    def test_refuse_multiple_nodes(self):
        with patch.object(releve, 'get', return_value=[{'type': 'node', 'node': 'a'}, {'type': 'node', 'node': 'b'}]):
            with self.assertRaises(ValueError):
                releve.collect()


if __name__ == '__main__':
    unittest.main()
