{
  description = "VS Code, rebuilt in Rust. No AI. No Account.";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { nixpkgs, ... }:
    let
      release = builtins.fromJSON (builtins.readFile ./nix/release.json);
      archs = {
        aarch64-linux = "arm64";
        x86_64-linux = "x64";
      };
      forAllSystems =
        f:
        nixpkgs.lib.genAttrs (builtins.attrNames archs) (
          system: f nixpkgs.legacyPackages.${system} archs.${system} release.hashes.${system}
        );
    in
    {
      packages = forAllSystems (
        pkgs: arch: hash: {
          default = pkgs.stdenv.mkDerivation {
            pname = "ghs-editor";
            inherit (release) version;

            src = pkgs.fetchurl {
              url = "https://github.com/ghsjulian/ghs-editor/releases/download/v${release.version}/GHS-Editor-${release.version}-linux-${arch}.tar.gz";
              inherit hash;
            };

            nativeBuildInputs = [
              pkgs.autoPatchelfHook
              pkgs.jq
              pkgs.wrapGAppsHook3
            ];

            buildInputs = [
              pkgs.cairo
              pkgs.glib
              pkgs.glib-networking
              pkgs.gtk3
              pkgs.libx11
              pkgs.libxcb
              pkgs.libxkbcommon
              pkgs.openssl
              pkgs.sqlite
              pkgs.stdenv.cc.cc.lib
              pkgs.webkitgtk_4_1
            ];

            runtimeDependencies = [
              pkgs.vulkan-loader
              pkgs.wayland
            ];

            dontStrip = true;
            dontWrapGApps = true;

            postPatch = ''
              jq 'del(.updateUrl)' resources/app/product.json > product.json.new
              mv product.json.new resources/app/product.json
            '';

            installPhase = ''
              runHook preInstall
              mkdir --parents $out/bin $out/lib
              cp --recursive . $out/lib/ghs-editor
              ln --symbolic $out/lib/ghs-editor/bin/ghs-editor $out/bin/ghs-editor
              install -D --mode=644 com.ghsjulian.ghs-editor.desktop --target-directory=$out/share/applications
              install -D --mode=644 ghs-editor.png --target-directory=$out/share/icons/hicolor/512x512/apps
              runHook postInstall
            '';

            postFixup = ''
              wrapGApp $out/lib/ghs-editor/ghs-editor --suffix PATH : ${pkgs.lib.makeBinPath [ pkgs.curl ]}
            '';

            meta = {
              description = "VS Code, rebuilt in Rust";
              homepage = "https://github.com/ghsjulian/ghs-editor";
              license = pkgs.lib.licenses.asl20;
              mainProgram = "ghs-editor";
              platforms = builtins.attrNames archs;
              sourceProvenance = [ pkgs.lib.sourceTypes.binaryNativeCode ];
            };
          };
        }
      );
    };
}
