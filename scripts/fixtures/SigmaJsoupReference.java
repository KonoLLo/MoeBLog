import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Element;

/** Reference library fixture. All input is synthetic and parsed in memory. */
class SigmaJsoupReference {
    private static void run(String id,String html,String selector,String attr) {
        List<String> values=new ArrayList<>();
        for(Element element:Jsoup.parse(html).select(selector)){
            String text;
            switch(attr){
                case "ownText": text=element.ownText();break;
                case "textNodes":
                    List<String> direct=new ArrayList<>();
                    for(var node:element.textNodes()) {
                        String value=node.text().trim();
                        if(!value.isEmpty())direct.add(value);
                    }
                    text=String.join("\n",direct);break;
                default:text=element.text();
            }
            if(!text.isEmpty())values.add(Base64.getEncoder().encodeToString(text.getBytes(StandardCharsets.UTF_8)));
        }
        System.out.println(id+"\t"+String.join(",",values));
    }
    public static void main(String[] args) {
        run("css","<div class='card'><b class='name'>甲</b></div><div class='card'><b class='name'>乙</b></div>",".card .name","text");
        run("text-selector","<dl id='list'><dt>其他</dt><dd><a>序</a></dd><dt>章节</dt><dd><a>一</a></dd><dd><a>二</a></dd></dl>","#list dt:contains(章节) ~ dd a","text");
        run("negation","<div id='body'><p>测试文字</p><p>示例广告</p><p>另一段</p></div>","#body p:not(:contains(示例广告))","text");
        run("sibling-eq","<ul><li class='candidate'>甲首</li><li class='candidate'>甲乙</li></ul><ul><li>其他</li><li class='candidate'>乙丙</li></ul>","li.candidate:eq(1)","text");
        run("sibling-lt","<ul><li>一</li><li>二</li></ul><ul><li>三</li><li>四</li></ul>","li:lt(1)","text");
        run("sibling-gt","<ul><li>一</li><li>二</li></ul><ul><li>三</li><li>四</li></ul>","li:gt(0)","text");
        run("own-text","<div id='note'> 甲  <b>仅子元素</b>\n 乙 </div>","#note","ownText");
        run("text-nodes","<div id='note'> 甲  <b>仅子元素</b>\n <i>子元素</i> 乙 </div>","#note","textNodes");
        run("preformatted","<div id='note'>甲<pre>乙  丙\n丁</pre>戊</div>","#note","text");
        run("hybrid-text","<div class='info'><p>忽略</p><p><span>合成作者</span></p></div>",".info > p:eq(1) span","text");
        run("hybrid-body","<section class='body'><div>忽略</div><div>甲<span>子元素</span>乙</div></section>",".body > div:eq(1)","textNodes");
        run("normalized-text","<div id='note'>甲<span>乙</span>  丙 \n <p>丁</p><p>戊</p><script>非正文</script></div>","#note","text");
    }
}
