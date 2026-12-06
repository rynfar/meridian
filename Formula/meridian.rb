class Meridian < Formula
  desc "Local API bridge for Claude and Antigravity subscriptions"
  homepage "https://github.com/rynfar/meridian"
  url "https://registry.npmjs.org/@rynfar/meridian/-/meridian-1.97.0.tgz"
  sha256 "a539f4f6ceb1e36f72b6b6caf98f2b1a9b440270520bc4b2e5f96dd04feabaf8"
  license "MIT"

  livecheck do
    url "https://registry.npmjs.org/-/package/@rynfar%2fmeridian/dist-tags"
    strategy :json do |json|
      json["latest"]
    end
  end

  depends_on :macos
  depends_on "node@22"

  def install
    node = Formula["node@22"]
    system node.opt_bin/"npm", "install", *std_npm_args(ignore_scripts: true)

    %w[meridian meridian-bookkeeping claude-max-proxy].each do |command|
      (bin/command).write_env_script libexec/"bin"/command, PATH: "#{node.opt_bin}:$PATH"
    end
  end

  test do
    assert_equal version.to_s, shell_output("#{bin}/meridian --version").strip
    assert_equal version.to_s, shell_output("#{bin}/claude-max-proxy --version").strip
    assert_match "meridian-bookkeeping", shell_output("#{bin}/meridian-bookkeeping --help")
  end
end
