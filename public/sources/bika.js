class Bika extends ComicSource {
  name = "哔咔漫画"
  key = "bika"
  version = "1.0.0"
  minAppVersion = "1.6.0"
  url = ""

  static API_KEY = "C69BAF41DA5ABD1FFEDC6D200DC13B76"
  static HASH_KEY = "~d}$Q7$eIni=V)9\\RK/P.RM4;Co[7z@"
  static APP_VERSION = "2.2.1.2.3.4"

  /** 哔咔有一堆镜像域名，单个被限流或连不上就换下一个 */
  static HOSTS = [
    "picaapi.part26.sbs",
    "picaapi.part26.art",
    "picaapi.part26.click",
    "picaapi.part26.help",
    "picaapi.part26.top",
    "picaapi.go2778.com",
  ]

  get uuid() {
    let u = this.loadData("_uuid")
    if (!u) {
      u = createUuid()
      this.saveData("_uuid", u)
    }
    return u
  }

  async request(fullPath, method = "GET", body = null) {
    let lastError = "所有线路都不通"
    for (const host of Bika.HOSTS) {
      try {
        return await this.requestHost(host, fullPath, method, body)
      } catch (e) {
        lastError = e
      }
    }
    throw lastError
  }

  /** 签名只认路径，不带查询参数 */
  async requestHost(host, fullPath, method = "GET", body = null) {
    const path = fullPath.split("?")[0]
    const time = Date.now().toString()
    const nonce = createUuid()
    const raw = (path + time + nonce + method + Bika.API_KEY).toLowerCase()
    const signature = await Convert.hmacString(Convert.encodeUtf8(Bika.HASH_KEY), Convert.encodeUtf8(raw), "sha256")

    const headers = {
      "api-key": Bika.API_KEY,
      accept: "application/vnd.picacomic.com.v1+json",
      "app-channel": "1",
      "app-version": Bika.APP_VERSION,
      "app-uuid": this.uuid,
      "app-platform": "android",
      "app-build-version": "45",
      time: time,
      nonce: nonce,
      signature: signature,
      "user-agent": "okhttp/3.8.1",
    }
    const token = this.loadData("token")
    if (token) headers.authorization = token
    if (body) headers["content-type"] = "application/json"

    const res =
      method === "POST"
        ? await Network.post("https://" + host + fullPath, headers, body ? JSON.stringify(body) : "")
        : await Network.get("https://" + host + fullPath, headers)
    if (res.status !== 200) throw `Invalid status code: ${res.status}`

    const json = JSON.parse(res.body)
    if (json.code !== 200) throw json.message || `code ${json.code}`
    return json.data
  }

  static imageUrl(m) {
    if (!m) return ""
    // 多数接口给 { fileServer, path }，个别给现成地址
    if (m.fileServer && m.path) return `${m.fileServer}/static/${m.path}`
    return m.url || ""
  }

  static parseComic(c) {
    return {
      id: c._id,
      title: c.title,
      subTitle: c.author || "",
      cover: Bika.imageUrl(c.thumb),
      tags: c.categories || [],
      description: c.description || "",
    }
  }

  /** 哔咔的接口不带 token 只返回空 data，先拦住给个明确提示 */
  requireLogin() {
    if (!this.loadData("token")) throw "这个源需要先登录：后台「漫画源」里点它的「登录」"
  }

  /** 列表接口的壳子不统一，comics 可能挂在 data 下也可能直接是 data */
  static listOf(data) {
    const box = data?.comics ?? data
    const docs = box?.docs ?? (Array.isArray(box) ? box : [])
    return { docs, pages: box?.pages ?? 1 }
  }

  account = {
    login: async (email, password) => {
      // 登录接口被限流（429）时走这条路：账号栏填 token，密码栏粘 token 本身。
      // token 可以在 PicaWeb 的开发者工具里，从任意 picaapi 请求的 authorization 头拿到。
      if (email === "token") {
        this.saveData("token", password)
        return "ok"
      }

      const data = await this.request("/auth/sign-in", "POST", { email, password })
      this.saveData("token", data.token)
      return "ok"
    },
    logout: () => {
      this.deleteData("token")
    },
    registerWebsite: "https://www.picacomic.com",
  }

  explore = [
    {
      title: "最近更新",
      type: "multiPageComicList",
      load: async (page) => {
        this.requireLogin()
        const data = await this.request(`/comics?page=${page}&c=${encodeURIComponent("连载中")}&s=ua`)
        const { docs, pages } = Bika.listOf(data)
        return { comics: docs.map(Bika.parseComic), maxPage: pages }
      },
    },
    {
      title: "24 小时榜",
      type: "multiPageComicList",
      load: async (page) => {
        this.requireLogin()
        const data = await this.request(`/comics/leaderboard/H24/VC?page=${page}`)
        const { docs } = Bika.listOf(data)
        return { comics: docs.map(Bika.parseComic), maxPage: 1 }
      },
    },
  ]

  static CATEGORIES = [
    "", "连载中", "已完结", "少年", "少女", "青年", "BL", "GL",
    "奇幻", "冒险", "搞笑", "校园", "科幻", "魔法", "治愈", "热血",
    "恋爱", "悬疑", "恐怖", "推理",
  ]

  category = {
    title: "哔咔漫画",
    parts: [
      {
        name: "分类",
        type: "fixed",
        itemType: "category",
        categories: Bika.CATEGORIES.map((c) => c || "全部"),
        categoryParams: Bika.CATEGORIES,
      },
    ],
  }

  categoryComics = {
    load: async (category, param, options, page) => {
      this.requireLogin()
      const sort = options[0] || "ua"
      const data = await this.request(`/comics?page=${page}&c=${encodeURIComponent(param)}&s=${sort}`)
      const { docs, pages } = Bika.listOf(data)
      return { comics: docs.map(Bika.parseComic), maxPage: pages }
    },
  }

  search = {
    load: async (keyword, options, page) => {
      this.requireLogin()
      const data = await this.request(`/comics/search?q=${encodeURIComponent(keyword)}&page=${page}`)
      const { docs, pages } = Bika.listOf(data)
      return { comics: docs.map(Bika.parseComic), maxPage: pages }
    },
  }

  comic = {
    loadInfo: async (id) => {
      this.requireLogin()
      const c = await this.request(`/comics/${id}`)

      // 章节可能分页，全部取回来。id 用 order，loadEp 靠它定位；
      // 个别接口只给 _id，退一步用它也能跳到章节页
      const chapters = new Map()
      let page = 1
      let pages = 1
      do {
        const eps = await this.request(`/comics/${id}/eps?page=${page}`)
        const box = eps.eps ?? eps
        for (const e of box.docs ?? []) chapters.set(String(e.order ?? e._id ?? ""), e.title ?? "")
        pages = box.pages ?? 1
        page++
      } while (page <= pages)

      return {
        title: c.title ?? c.comic?.title ?? "",
        cover: Bika.imageUrl(c.thumb ?? c.comic?.thumb),
        description: c.description ?? c.comic?.description ?? "",
        tags: {
          作者: [c.author ?? c.comic?.author ?? ""],
          分类: c.categories ?? c.comic?.categories ?? [],
          状态: [(c.finished ?? c.comic?.finished) ? "已完结" : "连载中"],
        },
        chapters: chapters,
      }
    },

    loadEp: async (comicId, epId) => {
      this.requireLogin()
      const images = []
      let page = 1
      let pages = 1
      do {
        const data = await this.request(`/comics/${comicId}/order/${epId}/pages?page=${page}`)
        const box = data.pages ?? data
        for (const p of box.docs ?? []) images.push(Bika.imageUrl(p.media ?? p))
        pages = box.pages ?? 1
        page++
      } while (page <= pages)
      return { images: images }
    },
  }
}
