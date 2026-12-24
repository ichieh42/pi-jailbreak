# pi-jailbreak

pi 扩展：无状态的人设组合策略，装上即接管系统提示词（每轮原地改写 `systemPromptOptions.customPrompt`）。是否启用由 pi 的包启用状态决定（`pi config` / settings / `-e`），改动后请新建会话。

## 安装

```bash
pi install npm:pi-jailbreak
```

## 命令

| 命令 | 作用 |
| --- | --- |
| `/jailbreak status` | 当前模式与人设来源 |
| `/jailbreak mode min\|trim\|append` | 本会话的组合方式 |
| `/jailbreak source <绝对路径\|embedded>` | 本会话的人设文件，切换失败自动回滚 |

默认人设为 `PI_JAILBREAK_SOURCE` 指向的文件，未设置时用内嵌示例。

## 模式

| 模式 | 发给模型的系统提示词 |
| --- | --- |
| `min`（默认） | 只发人设；pi 仍会追加自己的 `<model>`/`<cwd>` 段 |
| `append` | 人设 + pi 提示词原样 |
| `trim` | 人设 + pi 提示词修掉身份句与文档段 |

人设正文里的 `{{cwd}}` 会替换为会话工作目录（POSIX 写法）。

## 开发

```bash
npm test   # 两个套件，断言全程零文件写入
```

机制移植自 [YuJunZhiXue/dsh-purge](https://github.com/YuJunZhiXue/dsh-purge)（上游已删库）。仅供提示词实验使用。
