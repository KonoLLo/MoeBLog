import org.jsoup.Jsoup;
import java.util.Base64;
import java.nio.charset.StandardCharsets;
class SigmaTitleMatchesReference {
    public static void main(String[] args){
        String[][] cases={
            {"digit-range","<div class='content'><p>序言</p><p>第12章 测试标题</p><p>合成正文</p></div>","div.content p:matches(第[0-9]+章)"},
            {"digit-class","<div class='content'><p>序言</p><p>第7章 标题</p></div>","div.content p:matches(第\\d+章)"},
            {"literal-english","<p>Preface</p><p>Chapter 12 End</p>","p:matches(Chapter [0-9]+ End)"},
            {"no-match","<p>序言</p><p>第甲章</p>","p:matches(第[0-9]+章)"},
        };
        Base64.Encoder encoder=Base64.getEncoder();
        for(String[] row:cases){
            var results=Jsoup.parse(row[1]).select(row[2]).eachText();
            String result=results.size()==1?results.get(0):"";
            System.out.println(row[0]+"\t"+encoder.encodeToString(row[1].getBytes(StandardCharsets.UTF_8))+"\t"+encoder.encodeToString((row[2]+"@text").getBytes(StandardCharsets.UTF_8))+"\t"+encoder.encodeToString(result.getBytes(StandardCharsets.UTF_8)));
        }
        try{Jsoup.parse("<p>合成</p>").select("p:regex(合成)");throw new AssertionError("unexpected selector support");}
        catch(org.jsoup.select.Selector.SelectorParseException expected){System.err.println("Nonstandard :regex is rejected by upstream");}
    }
}
