---
name: deepseek-harness-session-delete
description: 为 DeepSeek Harness 桌面版的会话三点菜单安装或维护「删除会话」功能。用于删除普通或已归档会话、修复刚归档就无法删除的问题，或验证插件更新。适用于 DeepSeek Harness 本地会话。
---

# DeepSeek Harness 会话删除

插件源码位于 [assets/dsh-archive-delete](assets/dsh-archive-delete)。已验证的版本为 DeepSeek Harness 通用核心 `0.2.2-rc.5` 和 macOS 桌面版。安装前读取目标安装的核心版本。目标版本改变时，核对插件加载接口、会话写锁和 Agent 的释放方式。

## 安装或更新

1. 使用目标应用自带的 `dsh` 命令。macOS 安装在默认位置时，命令在 `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`。桌面配置名为 `desktop`。
2. 在工作目录用 `npm pack /path/to/assets/dsh-archive-delete --pack-destination /path/to/work` 生成安装包。用 `dsh plugin --profile desktop add "file:/absolute/path/to/package.tgz"` 安装。
3. 检查桌面配置的 `dsh.profile.bundles` 已包含 `dsh-archive-delete`，并确认实际解析出的插件版本与安装包一致。旧的失效 `link:` 依赖可能在 CLI 返回成功后仍保留旧链接。遇到这种情况，先用 `dsh plugin --profile desktop remove dsh-archive-delete` 移除旧插件，再安装并复查。
4. 当前打开的应用需要重新加载 Host 才能使用新版。加载后在会话行的「···」中，检查「归档会话」下方的红色「删除会话」。

## 验证归档后立即删除

在独立的 `DSH_HOME` 中使用临时会话验证。先让测试会话通过 Host 的会话控制器变成已加载状态，再从三点菜单归档。从「视图选项」切换到「仅显示已归档」，在同一次 Host 运行中确认删除。核对会话立即从列表消失，日志目录出现在会话存储目录旁的 `archive-trash` 中。另验证取消、删除未加载的归档会话，以及其他会话的文件仍在原处。

新归档的会话可能仍持有 Agent 和日志写锁。插件先检查后台活动，仅对已归档、空闲且由会话控制器持有的会话执行对应的生命周期释放。释放完成后再获取持久化写锁，移动日志目录，并更新归档和置顶状态。维护时保留这些顺序和移动失败后的回滚。找不到对应的生命周期或仍有任务活动时，让本次删除失败并保留会话。
