scripts 目录说明

以下命令均在项目根目录运行。

Docker

docker-build
  使用 docker/docker-compose.yml 重建前台、后台和 API 镜像，启动整套本地服务并等待就绪。
  sh scripts/docker-build

clean-docker-cache.local.sh
  查看 Docker 磁盘占用，或清理 desktop-linux 构建器的可回收缓存。
  该构建器由本机多个项目共用。清理时 Docker 会提示确认。
  ./scripts/clean-docker-cache.local.sh --status          查看磁盘占用
  ./scripts/clean-docker-cache.local.sh                   清理 48 小时未使用的构建缓存
  ./scripts/clean-docker-cache.local.sh --include-recent  清理时包含近期用过的缓存
  此文件由 .gitignore 排除，仅保存在本机。

test-docker-image.py
  在临时 Compose 项目中验证单体发布镜像，检查前后台页面、API、
  内置灵感库、数据持久化和故障恢复。测试结束后清理临时容器和卷。
  python3 scripts/test-docker-image.py --image istudio:local
  --report 可指定 JSON 测试报告的输出路径。

公共灵感库

prepare-image-catalog.py
  为 Docker 发布镜像生成公共灵感库清单，包含分类、提示词和带校验值的封面索引。
  默认从本地 Compose 的 PostgreSQL 读取数据，也可用 --snapshot 指定已有的 JSON 快照。
  默认写入 server/seed/inspiration-catalog.json，并在图片目录补齐按哈希命名的封面。
  python3 scripts/prepare-image-catalog.py --help

inspiration-bundle.py
  在环境之间迁移公共灵感库及其封面。
  export 将分类、提示词和引用的本地封面导出到指定目录。
  verify 离线校验迁移包内容和封面的 SHA-256。
  import 默认预检目标数据库的冲突，加 --apply 后才复制封面并写入数据库。
  python3 scripts/inspiration-bundle.py --help
  各子命令的参数可用 export --help、verify --help 或 import --help 查看。

normalize-inspiration-paths.py
  将已有公共灵感库的旧封面路径迁移为 inspiration/library/<SHA-256>.<扩展名>。
  默认连接本机的 i-studio-postgres-1 容器，预览需要迁移的记录数量。
  python3 scripts/normalize-inspiration-paths.py
  实际迁移需加 --apply，并用 --backup-dir 指定 uploads 目录外的新备份目录。
  脚本会先备份数据库记录，再迁移封面、更新图片引用，并归档旧文件。

开发数据库

reset-ai-development.py
  重置本地开发库的生图配置。清理公开模型、模型渠道和生图接口，
  同时清理没有产出资产的已结束生成任务及其已结算记录，清空其余已结算记录的供应商快照。
  通过 DEV_AI_RESET_DATABASE_URL 选定本地数据库，--backup-dir 指定备份目录，默认只预览。
  执行前需停止 API 和生成 worker。实际执行需设置 APP_ENV=development，传入 --apply，
  并用 --confirm-development 填写目标数据库名。脚本会在写入前备份相关数据。
  python3 scripts/reset-ai-development.py --help

自动化测试

test_inspiration_bundle.py
  测试灵感包导出、封面去重与校验，以及异常输入处理。设置 INSPIRATION_TEST_CONTAINER
  指向专用测试容器时，还会验证 PostgreSQL 导入的预检、提交、重试及冲突处理。

test_inspiration_paths.py
  测试旧封面路径迁移和发布清单生成，验证哈希路径、去重及缺失或越界文件的处理。

test_reset_ai_development.py
  使用模拟数据库命令测试重置脚本的防护条件，包括本地地址限制、预览模式、
  数据库名确认，以及存在未结算记录时的拦截。

test_update_image.py
  使用模拟 Docker 命令测试项目根目录的 update-image.sh，覆盖构建器选择、
  本地构建、多架构发布、参数校验和失败处理。

运行 test_ 开头的测试
  python3 -m unittest discover -s scripts -p 'test_*.py'
