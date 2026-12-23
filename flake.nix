{
  description = "pnpm-release-management toolchain — the formatter and runtimes the check chain shells out to";

  nixConfig = {
    extra-substituters = "https://nix.systemfsoftware.com";
    extra-trusted-public-keys = "nix-cache-1:wXA8I4DayNW9q6enUyQA/P/nT38pGSTLt374t3gsn7M=";
  };

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    comment-checker = {
      url = "github:systemfsoftware/comment-checker";
      inputs.nixpkgs.follows = "nixpkgs";
      inputs.tool-sandbox.follows = "tool-sandbox";
      inputs.pnpm-release-management.follows = "";
    };
    tool-sandbox = {
      url = "github:systemfsoftware/tool-sandbox";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    dprint.url = "github:systemfsoftware/dprint";
    # Bend 2, for the release PR's laws and proofs (release-pr/). Apache-2.0.
    bend = {
      url = "github:bendlang/bend";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    importPnpmLock = {
      url = "github:Scrumplex/importPnpmLock.nix/ca18d47b0e98a4b51404f69ce5ab51efb6ebc151";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = { self, nixpkgs, comment-checker, dprint, importPnpmLock, bend, tool-sandbox }:
    let
      systems = [ "x86_64-linux" "aarch64-linux" ];
      forEachSystem = fn: nixpkgs.lib.genAttrs systems (system: fn nixpkgs.legacyPackages.${system});
      iplFor = system: importPnpmLock.legacyPackages.${system};
    in
    {
      # Every tarball is its own fixed-output fetch keyed by the lockfile's own
      # `integrity`; callers pass no store hash.
      lib.mkPnpmWorkspacePackages = args:
        let
          ipl = iplFor args.pkgs.stdenv.hostPlatform.system;
        in
        (import ./nix/lib/pnpm-workspace-packages.nix) (
          { inherit (ipl) iplConfigHook; } // args
        );

      # The store a consumer's sandbox installs from: the lockfile's registry
      # packages plus the workspace tarballs it names as `file:` dependencies,
      # passed as `files` (directory relative to src -> derivation of *.tgz).
      # `lockFile` and `workspaceFile` are read at evaluation; pass them apart
      # from src when src is itself a derivation.
      lib.mkPnpmConsumerStore = { pkgs, src, pname ? "consumer", pnpm ? pkgs.pnpm_12, files ? { }, lockFile ? src + "/pnpm-lock.yaml", workspaceFile ? if pkgs.lib.isDerivation src then null else src + "/pnpm-workspace.yaml" }:
        (import ./nix/lib/pnpm-store.nix {
          inherit pkgs src pname pnpm files lockFile workspaceFile;
          inherit (iplFor pkgs.stdenv.hostPlatform.system) iplConfigHook;
        }).store;

      # The tarballs of producer flakes, whole, for a consumer's `files` and its
      # host install. No package is named by hand: see README, "Take a
      # producer's packages".
      lib.mkProducerTarballs = args: import ./nix/lib/producer-tarballs.nix args;

      packages = forEachSystem (pkgs:
        let
          ipl = iplFor pkgs.stdenv.hostPlatform.system;
          cc =comment-checker.packages.${pkgs.stdenv.hostPlatform.system}.comment-checker;
          denort = pkgs.callPackage ./nix/denort.nix { };
          sandbox = pkgs.callPackage ./nix/sandbox {
            delegationGate = tool-sandbox.lib.delegationGate pkgs { name = "sandbox"; };
          };
          workspace = self.lib.mkPnpmWorkspacePackages {
            inherit pkgs;
            src = self;
            pname = "pnpm-release-management";
            pnpm = pkgs.pnpm_11;

          };
          cliApp = appName:
            pkgs.callPackage ./nix/cli-app.nix {
              inherit (pkgs) pnpm_11 nodejs_26 deno;
              inherit (workspace) mitmCache;
              inherit (ipl) iplConfigHook;
              inherit denort;
              src = self;
              inherit appName;
            };
          changeset-management = cliApp "changeset-management";
          version-management = cliApp "version-management";
          github-release-management = cliApp "github-release-management";
          proofs = pkgs.callPackage ./nix/sandbox/proofs.nix {
            inherit pkgs sandbox;
            inherit (ipl) iplConfigHook;
            seccompDenyNs = tool-sandbox.lib.seccompDenyNs pkgs;
          };
        in workspace // {
          bendtt = pkgs.callPackage ./nix/bendtt.nix { bend = bend.packages.${pkgs.stdenv.hostPlatform.system}.default; };
          comment-checker = cc;
          inherit sandbox;
          sandbox-proofs = proofs.sandbox-proofs;
          inherit (proofs)
            sandbox-proofs-tiny-store
            sandbox-proofs-tiny-store-bumped
            sandbox-proofs-tampered-store
            sandbox-proofs-consumer-store
            sandbox-proofs-tiny-lib
            ;
          inherit changeset-management version-management github-release-management;
          release-tools = pkgs.symlinkJoin {
            name = "release-tools";
            paths = [ changeset-management version-management github-release-management ];
          };
          publish-tools = pkgs.callPackage ./nix/publish-tools.nix { };
          git-hooks = cliApp "git-hooks";
          npm-trust = pkgs.writeShellApplication {
            name = "npm-trust";
            runtimeInputs = [ pkgs.nodejs_26 pkgs.jq pkgs.curl pkgs.git ];
            text = builtins.readFile ./nix/npm-trust.sh;
          };
        });

      checks = forEachSystem (pkgs:
        let
          system = pkgs.stdenv.hostPlatform.system;
        in
        {
          # A lockfile-only dependency bump needs no hash edit: both stores build
          # from their own lockfile integrities.
          sandbox-proofs-tiny-stores = pkgs.linkFarm "sandbox-proofs-tiny-stores" [
            { name = "pinned"; path = self.packages.${system}.sandbox-proofs-tiny-store; }
            { name = "bumped"; path = self.packages.${system}.sandbox-proofs-tiny-store-bumped; }
          ];

          # An entry under `packages:` with no `resolution:` line must be refused
          # at evaluation time, not disappear into an offline-install fetch
          # error. Fixtures are inline so the check stays pure: no IFD.
          pnpm-lock-parser =
            let
              parser = import ./nix/lib/pnpm-lock.nix { inherit (pkgs) lib; };
              routedStore = args: import ./nix/lib/pnpm-store.nix ({
                inherit pkgs;
                inherit (iplFor pkgs.stdenv.hostPlatform.system) iplConfigHook;
                pnpm = pkgs.pnpm_12;
                pname = "routed";
                src = ./nix/sandbox/routed-workspace;
                lockFile = ./nix/sandbox/routed-workspace/sub/pnpm-lock.yaml;
              } // args);
              unresolvedFixture = builtins.toFile "pnpm-lock-unresolved.yaml" ''
                lockfileVersion: '9.0'

                packages:

                  left-pad@1.3.0:
                    engines: {node: '>=4'}

                snapshots:

                  left-pad@1.3.0: {}
              '';
              wellFormedFixture = builtins.toFile "pnpm-lock-well-formed.yaml" ''
                lockfileVersion: '9.0'

                packages:

                  ms@2.1.3:
                    resolution: {integrity: sha512-wells-formed-ms-integrity}

                  '@scope/thing@2.0.0':
                    resolution: {integrity: sha512-wells-formed-thing-integrity}

                  local@0.0.0:
                    resolution: {tarball: file:local-0.0.0.tgz}

                snapshots:

                  ms@2.1.3: {}
              '';
              scopedParser = import ./nix/lib/pnpm-lock.nix {
                inherit (pkgs) lib;
                registries = parser.registriesFromNpmrc "@thing:registry=https://registry.example.test:4873/\nstrict-peer-dependencies=true\n";
              };
              accepted = builtins.tryEval (builtins.deepSeq (parser.tarballCacheData unresolvedFixture) true);
              expectedCache = {
                "https://registry.npmjs.org/ms/-/ms-2.1.3.tgz" = { hash = "sha512-wells-formed-ms-integrity"; };
                "https://registry.npmjs.org/@scope/thing/-/thing-2.0.0.tgz" = {
                  hash = "sha512-wells-formed-thing-integrity";
                };
              };
            in
            pkgs.runCommand "pnpm-lock-parser" { } (
              assert accepted.success == false
                || throw "pnpm-lock.nix: tarballCacheData accepted a package entry with no resolution";
              assert parser.unresolvedPackages unresolvedFixture == [ "left-pad@1.3.0" ]
                || throw "pnpm-lock.nix: unresolvedPackages did not report the entry with no resolution";
              assert parser.tarballCacheData wellFormedFixture == expectedCache
                || throw "pnpm-lock.nix: a well-formed lockfile did not produce the expected tarball cache";
              assert parser.registriesFromNpmrc "@thing:registry=https://registry.example.test:4873/\nstrict-peer-dependencies=true\n"
                == { "@thing" = "https://registry.example.test:4873/"; }
                || throw "pnpm-lock.nix: registriesFromNpmrc did not read the scope's registry line";
              assert parser.registriesFromNpmrc (builtins.fromJSON ''"\ufeff"'' + ''
                @a:registry=https://a.example.test/ # routed to a
                @b:registry="https://b.example.test/"
                @c:registry='https://c.example.test/' ; quoted
                @d:registry=https://first.example.test/
                @d:registry=https://last.example.test/
                @e:registry=https://e.example.test/npm#v1
                @f:registry=https://f.example.test/
                @f:registry=
                @g:registry="https://g.example.test/
                @h:registry= ;
                @i:registry=https://i.example.test/
                @i:registry=" # an unclosed quote before a comment is skipped
              '')
                == {
                  "@a" = "https://a.example.test/";
                  "@b" = "https://b.example.test/";
                  "@c" = "https://c.example.test/";
                  "@d" = "https://last.example.test/";
                  "@e" = "https://e.example.test/npm#v1";
                  "@i" = "https://i.example.test/";
                }
                || throw "pnpm-lock.nix: registriesFromNpmrc misread a commented, quoted, repeated, emptied or unclosed scope line";
              assert (routedStore { }).tarballCacheData == {
                "https://registry.example.test:4873/@scope/thing/-/thing-2.0.0.tgz" = { hash = "sha512-routed-thing-integrity"; };
              }
                || throw "pnpm-store.nix: src's .npmrc did not route the scope of a lockfile kept outside src's root";
              assert (routedStore { registries = { "@scope" = "https://given.example.test/"; }; }).tarballCacheData == {
                "https://given.example.test/@scope/thing/-/thing-2.0.0.tgz" = { hash = "sha512-routed-thing-integrity"; };
              }
                || throw "pnpm-store.nix: an explicit registries argument did not replace src's .npmrc";
              assert scopedParser.tarballCacheData wellFormedFixture == expectedCache
                || throw "pnpm-lock.nix: a registry line for an unrelated scope changed a URL";
              assert (import ./nix/lib/pnpm-lock.nix {
                inherit (pkgs) lib;
                registries = { "@scope" = "https://registry.example.test:4873/"; };
              }).tarballCacheData wellFormedFixture == {
                "https://registry.npmjs.org/ms/-/ms-2.1.3.tgz" = { hash = "sha512-wells-formed-ms-integrity"; };
                "https://registry.example.test:4873/@scope/thing/-/thing-2.0.0.tgz" = {
                  hash = "sha512-wells-formed-thing-integrity";
                };
              }
                || throw "pnpm-lock.nix: a scoped package did not take its scope's registry URL";
              "touch $out\n"
            );

          # pnpm accepts a `dir/*` glob whose directory does not exist yet, so
          # the builder must too, and still find the public members elsewhere.
          # A workspace with no public member packs nothing and installs
          # nothing: its pnpm pin (never installable here) is not consulted.
          workspace-globs =
            let
              members = (self.lib.mkPnpmWorkspacePackages {
                inherit pkgs;
                src = ./nix/lib/fixtures/missing-glob-parent;
                pname = "missing-glob-parent";
              }).workspace-tarballs.passthru.members;
              privateOnly = (self.lib.mkPnpmWorkspacePackages {
                inherit pkgs;
                src = ./nix/lib/fixtures/private-only;
                pname = "private-only";
              }).workspace-tarballs;
            in
            pkgs.runCommand "workspace-globs" { nativeBuildInputs = [ pkgs.jq ]; } (
              assert map (e: e.name) members == [ "@fixture/web" ]
                || throw "pnpm-workspace-packages.nix: expected only @fixture/web from apps/* with packages/ absent";
              ''
                jq -e '. == []' ${privateOnly}/index.json
                touch $out
              ''
            );

          workspace-single-package =
            let
              tarballs = (self.lib.mkPnpmWorkspacePackages {
                inherit pkgs;
                src = ./nix/lib/fixtures/single-package;
                pname = "single-package";
              }).workspace-tarballs;
              members = tarballs.passthru.members;
              privateRoot = (self.lib.mkPnpmWorkspacePackages {
                inherit pkgs;
                src = ./nix/lib/fixtures/single-package-private;
                pname = "single-package-private";
              }).workspace-tarballs;
            in
            pkgs.runCommand "workspace-single-package" { nativeBuildInputs = [ pkgs.jq ]; } (
              assert map (e: e.name) members == [ "@fixture/single" ]
                || throw "pnpm-workspace-packages.nix: a single-package root was not the one member";
              assert map (e: e.attr) members == [ "single" ]
                || throw "pnpm-workspace-packages.nix: a single-package root's attribute did not drop the scope";
              assert map (e: e.tarball) members == [ "single-1.0.0.tgz" ]
                || throw "pnpm-workspace-packages.nix: a single-package root's tarball name did not follow its manifest";
              ''
                jq -e '. == [{ name: "@fixture/single", file: "single-1.0.0.tgz" }]' ${tarballs}/index.json
                tar -xOzf ${tarballs}/single-1.0.0.tgz package/package.json \
                  | jq -e '.name == "@fixture/single" and .version == "1.0.0"'
                jq -e '. == []' ${privateRoot}/index.json
                touch $out
              ''
            );

          # A member depending on a `file:` tarball packs only when the tarball
          # is laid into src where the lockfile names it.
          workspace-file-deps =
            let
              tarballs = (self.lib.mkPnpmWorkspacePackages {
                inherit pkgs;
                src = ./nix/lib/fixtures/file-deps;
                pname = "file-deps";
                files.".deps" = self.packages.${system}.sandbox-proofs-tiny-lib;
              }).workspace-tarballs;
            in
            pkgs.runCommand "workspace-file-deps" { nativeBuildInputs = [ pkgs.jq ]; } ''
              jq -e '. == [{ name: "@fixture/app", file: "app-1.0.0.tgz" }]' ${tarballs}/index.json
              touch $out
            '';

          pnpm-store-ignores-sources =
            let
              fixture = ./nix/lib/fixtures/file-deps;
              workspaceOf = src: self.lib.mkPnpmWorkspacePackages {
                inherit pkgs src;
                pname = "file-deps";
                files.".deps" = self.packages.${system}.sandbox-proofs-tiny-lib;
              };
              whole = workspaceOf fixture;
              withoutSource = workspaceOf (pkgs.lib.fileset.toSource {
                root = fixture;
                fileset = pkgs.lib.fileset.difference fixture (fixture + "/packages/app/index.js");
              });
            in
            assert whole.pnpm-store.drvPath == withoutSource.pnpm-store.drvPath
              || throw "pnpm-store.nix: the store's derivation changed when a non-manifest source file was removed";
            assert whole.workspace-tarballs.drvPath != withoutSource.workspace-tarballs.drvPath
              || throw "pnpm-store-ignores-sources: removing the source file changed nothing, so the check proves nothing";
            pkgs.runCommand "pnpm-store-ignores-sources" { } ''
              test -d ${whole.pnpm-store}/v11/files
              touch $out
            '';

          # A build from a lockfile cut down to some members installs only that
          # lockfile's importers with the dependencies it records, builds, and
          # packs only the members asked for, each with its manifest from src.
          # The full lockfile needs a tarball this build is never given. pnpm
          # 11 reinstalls before `pnpm run` when a manifest differs from the
          # install, which offline fails.
          workspace-lockfile-members =
            let
              tarballs = (self.lib.mkPnpmWorkspacePackages {
                inherit pkgs;
                src = ./nix/lib/fixtures/lockfile-members;
                pname = "lockfile-members";
                pnpm = pkgs.pnpm_11;
                members = [ "@fixture/wanted" ];
                lockFile = ./nix/lib/fixtures/lockfile-members/cut/pnpm-lock.yaml;
              }).workspace-tarballs;
            in
            pkgs.runCommand "workspace-lockfile-members" { nativeBuildInputs = [ pkgs.jq ]; } ''
              jq -e '. == [{ name: "@fixture/wanted", file: "wanted-1.0.0.tgz" }]' ${tarballs}/index.json
              [ "$(ls ${tarballs})" = "$(printf 'index.json\nwanted-1.0.0.tgz')" ]
              tar -xOzf ${tarballs}/wanted-1.0.0.tgz package/package.json \
                | jq -e '.devDependencies == { "@sandbox-proof/tiny-lib": "file:../../.deps/tiny-lib-1.0.0.tgz" }'
              touch $out
            '';

          # A consumer takes producer flakes whole. Each package lands under a
          # file name with no version, `index.json` lists them, and `overrides`
          # is the block a consumer's pnpm-workspace.yaml carries. Two producers
          # shipping one package are refused unless `precedence` orders them.
          producer-tarballs =
            let
              fake = members: {
                packages.${system}.workspace-tarballs = pkgs.lib.extendDerivation true { inherit members; }
                  (pkgs.runCommand "fake-tarballs" { } ''
                    mkdir "$out"
                    ${pkgs.lib.concatMapStrings (m: "echo ${m.name} > \"$out\"/${m.tarball}\n") members}
                  '');
              };
              real = {
                packages.${system}.workspace-tarballs = (self.lib.mkPnpmWorkspacePackages {
                  inherit pkgs;
                  src = ./nix/lib/fixtures/file-deps;
                  pname = "file-deps";
                  files.".deps" = self.packages.${system}.sandbox-proofs-tiny-lib;
                }).workspace-tarballs;
              };
              other = fake [
                { name = "@other/app"; attr = "app"; tarball = "app-2.0.0.tgz"; }
                { name = "@other/lib"; attr = "lib"; tarball = "lib-3.0.0.tgz"; }
              ];
              only = self.lib.mkProducerTarballs { inherit pkgs; producers = { inherit real; }; };
              merged = self.lib.mkProducerTarballs {
                inherit pkgs;
                producers = { inherit real other; };
                precedence = [ "real" "other" ];
              };
              reversed = self.lib.mkProducerTarballs {
                inherit pkgs;
                producers = { inherit real other; };
                precedence = [ "other" "real" ];
              };
              clash = builtins.tryEval (self.lib.mkProducerTarballs { inherit pkgs; producers = { inherit real other; }; }).drvPath;
            in
            assert clash.success == false
              || throw "mkProducerTarballs: two producers shipping `app` were accepted without precedence";
            assert only.overrides == "  \"@fixture/app@*\": file:.deps/app.tgz\n"
              || throw "mkProducerTarballs: overrides is not one version-free `name@*` file: entry per package";
            assert merged.overrides == "  \"@fixture/app@*\": file:.deps/app.tgz\n  \"@other/lib@*\": file:.deps/lib.tgz\n"
              || throw "mkProducerTarballs: a package two producers ship appears once";
            pkgs.runCommand "producer-tarballs" { nativeBuildInputs = [ pkgs.jq ]; } ''
              [ "$(ls ${only})" = "$(printf 'app.tgz\nindex.json')" ]
              jq -e '. == [{ file: "app.tgz", name: "@fixture/app" }]' ${only}/index.json
              cmp ${only}/app.tgz ${real.packages.${system}.workspace-tarballs}/app-1.0.0.tgz

              [ "$(ls ${merged})" = "$(printf 'app.tgz\nindex.json\nlib.tgz')" ]
              cmp ${merged}/app.tgz ${real.packages.${system}.workspace-tarballs}/app-1.0.0.tgz
              jq -e '. == [{ file: "app.tgz", name: "@fixture/app" }, { file: "lib.tgz", name: "@other/lib" }]' ${merged}/index.json
              [ "$(cat ${reversed}/app.tgz)" = "@other/app" ]

              mkdir consumer && cd consumer
              echo stale > old.tgz && mkdir .deps && cp old.tgz .deps/old.tgz
              ${only.shellHook}
              [ -f .deps/app.tgz ] && [ ! -L .deps/app.tgz ] && [ -f .deps/index.json ] && [ ! -e .deps/old.tgz ]
              cmp .deps/app.tgz ${only}/app.tgz
              touch $out
            '';

          # The consumer route end to end: a lockfile that names
          # `file:.deps/tiny-lib.tgz` installs from the store built with the
          # producer's tarballs, and its pnpm-workspace.yaml is the generated
          # overrides block.
          producer-consumer-store =
            let
              producer.packages.${system}.workspace-tarballs = pkgs.lib.extendDerivation true
                { members = [{ name = "@sandbox-proof/tiny-lib"; attr = "tiny-lib"; tarball = "tiny-lib-1.0.0.tgz"; }]; }
                self.packages.${system}.sandbox-proofs-tiny-lib;
              tarballs = self.lib.mkProducerTarballs { inherit pkgs; producers = { inherit producer; }; };
            in
            assert builtins.readFile ./nix/lib/fixtures/producer-consumer/pnpm-workspace.yaml == "overrides:\n${tarballs.overrides}"
              || throw "producer-consumer fixture: pnpm-workspace.yaml is not the generated overrides block";
            self.lib.mkPnpmConsumerStore {
              inherit pkgs;
              src = ./nix/lib/fixtures/producer-consumer;
              pname = "producer-consumer";
              pnpm = pkgs.pnpm_12;
              files.".deps" = tarballs;
            };
        });

      devShells = forEachSystem (pkgs: {
        # Only tools that do not build this repository's source: holding the release apps, the sandbox or the pnpm
        # store here rebuilt them before every command after any edit (see docs/solutions/build-errors/
        # default-dev-shell-rebuilt-the-release-apps.md). They live in `apps`.
        default = pkgs.mkShell {
          packages = [
            dprint.packages.${pkgs.stdenv.hostPlatform.system}.default
            self.packages.${pkgs.stdenv.hostPlatform.system}.comment-checker
            pkgs.nodejs_26
            pkgs.pnpm_11
            pkgs.deno
            bend.packages.${pkgs.stdenv.hostPlatform.system}.default
          ];
        };

        # The repository's own builds, for local use and for sandbox.yml. They compile this repository's source, so
        # entering this shell after an edit rebuilds them; nothing that runs on every check belongs in it.
        apps = pkgs.mkShell {
          packages = [
            self.packages.${pkgs.stdenv.hostPlatform.system}.sandbox
            self.packages.${pkgs.stdenv.hostPlatform.system}.release-tools
            pkgs.nodejs_26
            pkgs.pnpm_11
          ];
          SANDBOX_PNPM_STORE = self.packages.${pkgs.stdenv.hostPlatform.system}.pnpm-store;
        };

        # The shell CI's checks run in: only the tools they spawn. The release apps, the sandbox's pnpm store and the
        # Bend kernel are built from this repository's source or compiled, so a change would rebuild them on every
        # run, and no check runs them.
        ci = pkgs.mkShell {
          packages = [
            pkgs.git
            dprint.packages.${pkgs.stdenv.hostPlatform.system}.default
            self.packages.${pkgs.stdenv.hostPlatform.system}.comment-checker
            pkgs.nodejs_26
            pkgs.pnpm_11
            pkgs.deno
          ];
        };
      });
    };
}
