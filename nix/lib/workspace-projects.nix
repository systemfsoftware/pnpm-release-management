{ lib, src }:
let
  workspaceFile = src + "/pnpm-workspace.yaml";
  lines = if builtins.pathExists workspaceFile then
    lib.splitString "\n" (builtins.readFile workspaceFile)
  else [ ];

  blockEntries = key: entry:
    (builtins.foldl'
      (acc: line:
        if builtins.match "${key}:[[:space:]]*" line != null then acc // { on = true; }
        else if acc.on && builtins.match "[^[:space:]-].*" line != null then acc // { on = false; }
        else if acc.on && entry line != null then acc // { found = acc.found ++ [ (builtins.head (entry line)) ]; }
        else acc)
      { on = false; found = [ ]; }
      lines).found;

  declaresPackages =
    builtins.any (line: builtins.match ''["']?packages["']?[[:space:]]*:.*'' line != null) lines;

  globs = blockEntries "packages" (line:
    builtins.match ''[[:space:]]*-[[:space:]]+["']?([^"'#]+[^"'#[:space:]])["']?[[:space:]]*(#.*)?'' line);

  dirsOf = glob:
    if lib.hasPrefix "!" glob then [ ]
    else if lib.hasSuffix "/*" glob then
      let parent = lib.removeSuffix "/*" glob;
      in if !builtins.pathExists (src + "/${parent}") then [ ]
      else lib.mapAttrsToList (name: _: "${parent}/${name}")
        (lib.filterAttrs (name: type: type == "directory" && builtins.pathExists (src + "/${parent}/${name}/package.json"))
          (builtins.readDir (src + "/${parent}")))
    else if lib.hasInfix "*" glob then
      throw "mkPnpmWorkspacePackages: workspace glob '${glob}' is not supported; use 'dir/*' or a literal path"
    else if builtins.pathExists (src + "/${glob}/package.json") then [ glob ]
    else [ ];

  excluded = map (lib.removePrefix "!") (lib.filter (lib.hasPrefix "!") globs);

  rootProject =
    if !declaresPackages && builtins.pathExists (src + "/package.json") then
      let manifest = lib.importJSON (src + "/package.json");
      in if (manifest.name or null) != null && !((manifest.private or false)) then [ "." ] else [ ]
    else [ ];
in
{
  projects =
    if declaresPackages then lib.filter (dir: !(builtins.elem dir excluded)) (lib.unique (lib.concatMap dirsOf globs))
    else rootProject;

  patchFiles = blockEntries "patchedDependencies" (line:
    let m = builtins.match ''[[:space:]]+.*:[[:space:]]+["']?([^"'#[:space:]]+[.]patch)["']?[[:space:]]*(#.*)?'' line;
    in if m == null then null else [ (lib.removePrefix "./" (builtins.head m)) ]);
}
