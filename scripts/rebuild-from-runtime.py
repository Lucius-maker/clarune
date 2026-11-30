#!/usr/bin/env python3
"""Rebuild Clarune's portable app using an existing, security-fused Clarune runtime.

The engine is copied byte-for-byte. Only app source, assets and launchers change.
This path does not require an Internet connection or npm packages on the builder.
"""
from pathlib import Path
import argparse
import hashlib
import importlib.util
import json
import os
import shutil

ROOT = Path(__file__).resolve().parent.parent
SOURCES = ('src','assets','scripts','test','docs','package.json','package-lock.json','LICENSE','THIRD_PARTY_NOTICES.md','README.md','README.zh-CN.md')
ENGINE = ('clarune-bin','chrome-sandbox','chrome_crashpad_handler','chrome_100_percent.pak','chrome_200_percent.pak','icudtl.dat','libffmpeg.so','libEGL.so','libGLESv2.so','libvk_swiftshader.so','libvulkan.so.1','locales','resources.pak','snapshot_blob.bin','v8_context_snapshot.bin','vk_swiftshader_icd.json','version','LICENSE','LICENSES.chromium.html')


def copy(source, destination):
    destination.parent.mkdir(parents=True, exist_ok=True)
    if source.is_dir(): shutil.copytree(source, destination, dirs_exist_ok=True)
    else: shutil.copy2(source, destination)


def source_tree(destination):
    for entry in SOURCES:
        source=ROOT/entry
        if source.exists(): copy(source,destination/entry)


def digest(path):
    with path.open('rb') as stream: return hashlib.file_digest(stream,'sha256').hexdigest()


def check_fuses(binary):
    data=binary.read_bytes(); sentinel=b'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'; offset=data.find(sentinel)
    if offset < 0 or data[offset+32] != 1: raise ValueError('Cannot verify Electron V1 security fuses')
    count=data[offset+33]; states=data[offset+34:offset+34+count]
    # V1 index: 0 RunAsNode, 2 NODE_OPTIONS, 3 CLI inspector, 6 file:// privileges.
    if count<7 or any(states[index]!=ord('0') for index in (0,2,3,6)):
        raise ValueError('Refusing to ship a runtime with debugging/Node/file privilege fuses enabled')
    return states.decode('ascii')


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--runtime',required=True,type=Path,help='Extracted Clarune Linux x64 runtime')
    parser.add_argument('--output',type=Path,default=ROOT/'dist')
    parser.add_argument('--stage-only',action='store_true',help='Prepare package directories for inspection, without archiving')
    args=parser.parse_args(); runtime=args.runtime.resolve(strict=True); output=args.output.resolve();output.mkdir(parents=True,exist_ok=True)
    pkg=json.loads((ROOT/'package.json').read_text());version=pkg['version']
    if not all(c.isalnum() or c in '.+-' for c in version): raise ValueError('Unsafe package version')
    fuses=check_fuses(runtime/'clarune-bin')
    engine_hash=digest(runtime/'clarune-bin')
    stage=output/f'Clarune-{version}-linux-x64';source_stage=output/f'Clarune-{version}-source'
    if runtime==stage: raise ValueError('Input runtime and output must differ')
    for directory in (stage,source_stage):
        if directory.exists(): shutil.rmtree(directory)
        directory.mkdir()
    for name in ENGINE:
        source=runtime/name
        if source.exists():copy(source,stage/name)
    application=stage/'resources/app';application.mkdir(parents=True)
    for name in ('src','assets'):copy(ROOT/name,application/name)
    app_pkg={k:pkg[k] for k in ('name','productName','version','description','main','author','license','dependencies')}
    (application/'package.json').write_text(json.dumps(app_pkg,ensure_ascii=False,indent=2)+'\n')
    for name,version_required in pkg['dependencies'].items():
        dependency=runtime/'resources/app/node_modules'/name
        manifest=json.loads((dependency/'package.json').read_text())
        if manifest['version']!=version_required:raise ValueError(f'Runtime dependency version mismatch: {name}')
        if manifest.get('dependencies'):raise ValueError('Nested dependencies need the npm build path')
        copy(dependency,application/'node_modules'/name)
    copy(ROOT/'LICENSE',application/'LICENSE')
    for name in ('README.md','README.zh-CN.md','THIRD_PARTY_NOTICES.md','docs'):copy(ROOT/name,stage/name)
    copy(ROOT/'LICENSE',stage/'LICENSE-CLARUNE')
    for ext in ('svg','png'):copy(ROOT/f'assets/icon.{ext}',stage/f'clarune.{ext}')
    for source,target in (('launch-linux.sh','clarune'),('install-user.sh','install-user.sh'),('uninstall-user.sh','uninstall-user.sh')):
        copy(ROOT/'scripts'/source,stage/target);(stage/target).chmod(0o755)
    (stage/'clarune-bin').chmod(0o755)
    # Preserve the original sandbox configuration; never add setuid or --no-sandbox.
    if (stage/'chrome-sandbox').exists():(stage/'chrome-sandbox').chmod(0o755)
    source_tree(stage/'source');source_tree(source_stage)
    epoch=int(os.environ.get('SOURCE_DATE_EPOCH','1792886400'))
    info={'product':'Clarune','version':pkg['version'],'releaseStatus':'beta-internal','target':'linux-x64',
          'electron':(runtime/'version').read_text().strip(),'engineReusedWithoutModification':True,'engineSHA256':engine_hash,
          'sandboxDisabled':False,'fuseWire':fuses,'sourceDateEpoch':epoch,'productionPackages':pkg['dependencies'],
          'changes':['two-row browser chrome: tabs above address bar','no sidebar in horizontal modes','new single-source blue/cyan icon','desktop icon cache refresh','page-declared favicon support without letter fallbacks','tab reorder, search, overflow and keyboard selection','translation provider fallback with bounded requests','in-place visible text translation with source restoration','bookmark/history domain autocomplete and usage-ranked home shortcuts','offline 2048, memory-card and snake mini-games','HTTPS-only password save and opt-in autofill using OS-backed safeStorage']}
    (stage/'BUILD-INFO.json').write_text(json.dumps(info,ensure_ascii=False,indent=2)+'\n')
    if digest(stage/'clarune-bin')!=engine_hash:raise ValueError('Engine bytes changed')
    if args.stage_only:
        print(stage);print(source_stage);return
    spec=importlib.util.spec_from_file_location('archive_builder',ROOT/'scripts/package-archive.py');module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
    archives=[]
    for directory in (stage,source_stage):
        target=output/(directory.name+'.tar.gz');module.archive(directory,target,epoch);archives.append(target);print(f'{target}  {target.stat().st_size} bytes')
    sums=''.join(f'{digest(file)}  {file.name}\n' for file in archives)
    (output/'SHA256SUMS').write_text(sums)
    print(output/'SHA256SUMS')


if __name__=='__main__':main()
