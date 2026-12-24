import org.jsoup.Jsoup;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
class SigmaJsoupDynamicTextReference {
    static void out(String k,String v){System.out.println(k+"\t"+Base64.getEncoder().encodeToString(v.getBytes(StandardCharsets.UTF_8)));}
    public static void main(String[] args){
        var doc=Jsoup.parse("<p class='x'>甲<span>乙</span>丙</p><p class='x'>丁<br>戊</p><pre class='x'>甲   乙\n丙</pre><p class='x'>甲<script>隐藏</script>乙</p><div class='x'>甲<p>乙</p>丙<script>x</script>丁<br>戊<span>己</span>庚</div>");
        var nodes=doc.select(".x");
        for(int i=0;i<nodes.size();i++){out("text-"+i,nodes.get(i).text());out("own-"+i,nodes.get(i).ownText());}
        out("list-text",nodes.text());
    }
}
